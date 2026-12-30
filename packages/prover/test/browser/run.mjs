// SPDX-License-Identifier: GPL-3.0-or-later
// Runs the built package in Chrome, bundled as an app would. Needs `build:wasm` and `build`.
// To time another circuit, pass its name, a folder with <name>.wasm, <name>.zkey and
// <name>.input.json, and the threads each engine gets:
//   node test/browser/run.mjs transact_1x1 <folder> 4
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { groth16 } from 'snarkjs'
import { serveCircuit } from './site.mjs'

const [name, dir, threads = '4'] = process.argv.slice(2)
const web = await serveCircuit(name, dir, threads)
const { base, circuit, input, vkey, artifacts, arkworksUrl } = web

const browser = await chromium.launch({ channel: 'chrome' })
const system = await browser.newBrowserCDPSession()

/** The most memory any page process held, read from `ps` until the returned function is called. */
function watchMemory() {
  let peak = 0
  let running = true
  const loop = (async () => {
    while (running) {
      const { processInfo } = await system.send('SystemInfo.getProcessInfo')
      const ids = processInfo.filter((x) => x.type === 'renderer').map((x) => x.id)
      const rows = execFileSync('ps', ['-o', 'rss=', '-p', ids.join(',')], { encoding: 'utf8' })
      peak = Math.max(peak, ...rows.trim().split(/\s+/).map(Number))
      await new Promise((done) => setTimeout(done, 50))
    }
  })()
  return async () => {
    running = false
    await loop
    return Math.round(peak / 1024)
  }
}

async function check(title, path, engine, options) {
  const page = await browser.newPage()
  await page.goto(base + path)
  const run = {
    options: { artifacts, timeoutMs: 60_000, threads: Number(threads), ...options },
    circuit,
    input,
    times: 6,
  }
  const memory = watchMemory()
  const made = await page.evaluate((x) => globalThis.prove(x), run)
  const peak = await memory()
  await page.close()
  assert.equal(made.engine, engine)
  assert.equal(await groth16.verify(vkey, made.publicSignals, made.proof), true)
  const altered = [String(BigInt(made.publicSignals[0]) + 1n), ...made.publicSignals.slice(1)]
  assert.equal(await groth16.verify(vkey, altered, made.proof), false)
  const [first, ...later] = made.ms
  const median = later.sort((x, y) => x - y)[2]
  console.log(`${title}: ${engine}, first ${first} ms, then ${median} ms, peak ${peak} MB`)
}

/** A page with other pinned hashes doesn't take the files away from one that is still open. */
async function twoBuilds(context, whole) {
  const options = { artifacts, arkworksUrl, threads: Number(threads) }
  const old = await context.newPage()
  await old.goto(base)
  await old.evaluate((x) => globalThis.load(x), { options, circuit })
  const next = await context.newPage()
  await next.goto(base)
  const other = { ...artifacts[circuit].wasm, sha256: '00'.repeat(32) }
  const another = { options: { artifacts: { [circuit]: { wasm: other, zkey: other } } }, circuit }
  // Its own files are wrong, but by then it has looked for old ones to delete.
  const open = () => next.evaluate((x) => globalThis.load(x).catch(({ code }) => code), another)
  assert.equal(await open(), 'artifact hash')
  assert.deepEqual(await next.evaluate(() => globalThis.stored()), whole)
  web.setup.seen.length = 0
  const prove = ([name, values]) => globalThis.waiting.prove(name, values)
  const made = await old.evaluate(prove, [circuit, input])
  assert.equal(await groth16.verify(vkey, made.publicSignals, made.proof), true)
  assert.deepEqual(web.setup.seen, [])
  await old.close()
  // Chrome lets go of a closed page's locks a little later, and each visit looks again.
  let left = whole
  for (let i = 0; i < 50 && left.length; i++) {
    assert.equal(await open(), 'artifact hash')
    left = await next.evaluate(() => globalThis.stored())
    if (left.length) await next.waitForTimeout(100)
  }
  assert.deepEqual(left, [], 'nobody uses them now')
}

/** One profile, opened again and again. Each page is new, so only storage outlives it. */
async function visits() {
  const context = await browser.newContext()
  const cdp = await context.newCDPSession(await context.newPage())
  const visit = async (change = async () => {}) => {
    web.setup.seen.length = 0
    await cdp.send('Network.clearBrowserCache')
    const page = await context.newPage()
    await page.goto(base)
    await change(page)
    const options = { artifacts, arkworksUrl, threads: Number(threads) }
    const made = await page.evaluate((x) => globalThis.visit(x), { options, circuit, input })
    assert.equal(await groth16.verify(vkey, made.publicSignals, made.proof), true)
    await page.close()
    return { files: web.setup.seen.length, stored: made.stored }
  }
  const pinned = Object.values(artifacts[circuit]).map((x) => x.sha256)
  const whole = pinned
    .map((hash) => ({ name: hash, hash }))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  assert.deepEqual(await visit(), { files: 2, stored: whole })
  assert.deepEqual(await visit(), { files: 0, stored: whole }, 'nothing is downloaded again')
  const damaged = await visit((page) => page.evaluate((hash) => globalThis.damage(hash), pinned[1]))
  assert.deepEqual(damaged, { files: 1, stored: whole }, 'a damaged file is replaced')
  const cleared = await visit(() =>
    cdp.send('Storage.clearDataForOrigin', { origin: base, storageTypes: 'cache_storage' })
  )
  assert.deepEqual(cleared, { files: 2, stored: whole })
  await cdp.send('Storage.clearDataForOrigin', { origin: base, storageTypes: 'cache_storage' })
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: base, quotaSize: 1000 })
  assert.equal((await visit()).files, 2, 'a full device still proves')
  assert.deepEqual(await visit(), { files: 2, stored: [] })
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: base })
  assert.deepEqual(await visit(), { files: 2, stored: whole })
  web.setup.storage = false
  // The files are there, so downloading them shows that neither the page nor its worker sees them.
  assert.deepEqual(await visit(), { files: 2, stored: [] }, 'blocked storage still proves')
  web.setup.storage = true
  assert.deepEqual(await visit(), { files: 0, stored: whole })
  await twoBuilds(context, whole)
  await context.close()
  console.log('stored files: kept, checked, replaced, and not needed')
}

try {
  await check('isolated page', '/', 'arkworks', { arkworksUrl })
  await check('ordinary page', '/plain', 'snarkjs', { arkworksUrl })
  await check('arkworks missing', '/', 'snarkjs', { arkworksUrl: '/arkworks/none.js' })
  await visits()
} finally {
  await browser.close()
  web.close()
}
process.exit(0) // snarkjs keeps its threads open

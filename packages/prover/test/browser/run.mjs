// SPDX-License-Identifier: GPL-3.0-or-later
// Runs the built package in Chrome, bundled as an app would. Needs `build:wasm` and `build`.
// To time another circuit, pass its name, a folder with <name>.wasm, <name>.zkey and
// <name>.input.json, and the threads each engine gets:
//   node test/browser/run.mjs transact_1x1 <folder> 4
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, relative, sep } from 'node:path'
import { chromium } from 'playwright-core'
import { groth16, zKey } from 'snarkjs'
import { build } from 'vite'

const root = join(import.meta.dirname, '../..')
const work = join(root, 'test/circuit/.work')
const [name = 'steps', dir = work, threads = '4'] = process.argv.slice(2)
if (name === 'steps') copyFileSync(join(root, 'test/circuit/steps.wasm'), join(dir, 'steps.wasm'))
const circuit = name === 'steps' ? 'deposit' : name
const read = (path) => readFileSync(join(dir, path))
const input =
  name === 'steps'
    ? { secret: '123456789', amount: '1000', context: '42' }
    : JSON.parse(read(`${name}.input.json`))
const zkey = new Uint8Array(read(`${name}.zkey`))
const vkey = await zKey.exportVerificationKey(zkey)

const site = mkdtempSync(join(tmpdir(), 'prover-'))
await build({
  root: import.meta.dirname,
  configFile: false,
  logLevel: 'error',
  worker: { format: 'es' },
  build: { outDir: site, target: 'es2022', emptyOutDir: true },
})

// snarkjs starts a thread for each core it sees, so the served code sees as many as asked for.
const cores = `Object.defineProperty(navigator, 'hardwareConcurrency', { value: ${Number(threads)} });`
const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' }
const isolation = { 'document-isolation-policy': 'isolate-and-credentialless' }
// Every file the page may ask for, by address. Nothing else is served.
const files = new Map([
  ['/', join(site, 'index.html')],
  ['/plain', join(site, 'index.html')],
  [`/circuit/${name}.wasm`, join(dir, `${name}.wasm`)],
  [`/circuit/${name}.zkey`, join(dir, `${name}.zkey`)],
])
const addFolder = (prefix, folder) => {
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    if (entry.isFile()) files.set(prefix + relative(folder, path).split(sep).join('/'), path)
  }
}
addFolder('/', site)
addFolder('/arkworks/', join(root, 'wasm/threads'))

const server = createServer((req, res) => {
  const path = files.get(req.url)
  if (!path) return res.writeHead(404).end()
  const type = types[extname(path)] ?? 'application/octet-stream'
  const own = path.startsWith(site) && type === 'text/javascript'
  res.writeHead(200, { 'content-type': type, ...(req.url === '/plain' ? {} : isolation) })
  res.end(own ? cores + readFileSync(path) : readFileSync(path))
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const base = `http://localhost:${server.address().port}`

const pin = (file) => ({
  url: `/circuit/${file}`,
  sha256: createHash('sha256').update(read(file)).digest('hex'),
})
const artifacts = { [circuit]: { wasm: pin(`${name}.wasm`), zkey: pin(`${name}.zkey`) } }
const arkworksUrl = '/arkworks/prover.js'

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

try {
  await check('isolated page', '/', 'arkworks', { arkworksUrl })
  await check('ordinary page', '/plain', 'snarkjs', { arkworksUrl })
  await check('arkworks missing', '/', 'snarkjs', { arkworksUrl: '/arkworks/none.js' })
} finally {
  await browser.close()
  server.close()
  rmSync(site, { recursive: true })
}
process.exit(0) // snarkjs keeps its threads open

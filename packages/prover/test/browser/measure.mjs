// SPDX-License-Identifier: GPL-3.0-or-later
// Times visits with and without stored files, and reads the memory of Chrome meanwhile.
//   pnpm --filter @galeon/prover measure            here, with the page's thread slowed down
//   pnpm --filter @galeon/prover measure --phone    on a phone connected with adb
// Needs `build:wasm`, `build` and the download of packages/circuits. The page goes through every
// visit by itself. See the README.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { groth16 } from 'snarkjs'
import { cases } from '../../../circuits/test/cases.mjs'
import { serveCircuit } from './site.mjs'

const name = 'transact_1x1'
const keys = join(import.meta.dirname, '../../../circuits/.work/keys')
const phone = process.argv.includes('--phone')
const SLOWER = 4
const ROUNDS = 3
const PORT = 4199

// A first visit has nothing stored. The one after it finds what the first one left.
const round = [
  { title: 'without storage', storage: false, clear: false },
  { title: 'first visit', storage: true, clear: true },
  { title: 'next visit', storage: true, clear: false },
]
const steps = Array.from({ length: ROUNDS }, () => round).flat()

// Without blocking, because this process also serves the files.
const exec = promisify(execFile)
const run = async (command, ...args) => (await exec(command, args)).stdout
/** The memory of each process of Chrome, in MB: `page` for the largest one that draws a page. */
async function memoryNow(pids) {
  const rows = phone
    ? await run('adb', 'shell', 'ps', '-A', '-o', 'RSS,NAME')
    : await run('ps', '-o', 'rss=,args=', '-p', (await pids()).join(','))
  const mine = rows
    .split('\n')
    .map((row) => /^\s*(\d+)\s+(.*)$/.exec(row))
    .filter((x) => x && (!phone || x[2].startsWith('com.android.chrome')))
    .map(([, rss, title]) => ({ mb: Number(rss) / 1024, title }))
  const isPage = ({ title }) => /type=renderer|:sandboxed_process/.test(title)
  const all = mine.reduce((sum, { mb }) => sum + mb, 0)
  return { page: Math.max(0, ...mine.filter(isPage).map((x) => x.mb)), all }
}

const web = await serveCircuit(name, keys, undefined, PORT, cases[name].input)
const options = { artifacts: web.artifacts, arkworksUrl: web.arkworksUrl }
const results = []
let peak = { page: 0, all: 0 }
const finished = new Promise((done) => {
  web.setup.storage = steps[0].storage
  web.setup.next = () => {
    const step = steps[results.length]
    peak = { page: 0, all: 0 }
    web.setup.seen.length = 0
    return step && { ...step, look: false, options, circuit: web.circuit, input: web.input }
  }
  web.setup.result = (made) => {
    results.push({ ...steps[results.length], ...made, files: web.setup.seen.length, peak })
    web.setup.storage = steps[results.length]?.storage ?? true
    if (results.length === steps.length) done()
  }
})

let close = async () => {}
let pids = async () => []
if (phone) {
  await run('adb', 'reverse', `tcp:${PORT}`, `tcp:${PORT}`)
  console.log(`Open ${web.base}/measure in Chrome on the phone, and keep the screen on.`)
} else {
  // A profile on disk: a private window keeps its storage in memory.
  const profile = mkdtempSync(join(tmpdir(), 'profile-'))
  const args = ['--remote-debugging-port=0', '--disable-features=IsolateSandboxedIframes']
  const context = await chromium.launchPersistentContext(profile, { channel: 'chrome', args })
  const find = () => run('pgrep', '-f', '--', `user-data-dir=${profile}`)
  pids = async () => (await find()).trim().split('\n')
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWER })
  await page.goto(`${web.base}/measure`)
  close = async () => {
    await context.close()
    rmSync(profile, { recursive: true, force: true })
  }
}

let watching = true
const watch = (async () => {
  while (watching) {
    try {
      const now = await memoryNow(pids)
      peak = { page: Math.max(peak.page, now.page), all: Math.max(peak.all, now.all) }
    } catch {
      // A process can end between the two commands.
    }
    await new Promise((done) => setTimeout(done, phone ? 200 : 50))
  }
})()
await finished
watching = false
await watch
await close()
web.close()

const middle = (list) => Math.round([...list].sort((a, b) => a - b)[Math.floor(list.length / 2)])
for (const { publicSignals, proof } of results) {
  assert.equal(await groth16.verify(web.vkey, publicSignals, proof), true)
}
console.log(`${name}, ${results[0].engine}, median of ${ROUNDS}. MB are the most while it lasted.`)
console.table(
  round.map(({ title }) => {
    const own = results.filter((x) => x.title === title)
    return {
      visit: title,
      downloads: middle(own.map((x) => x.files)),
      'files ready ms': middle(own.map((x) => x.ready)),
      'proof done ms': middle(own.map((x) => x.ms)),
      'page MB': middle(own.map((x) => x.peak.page)),
      'all of Chrome MB': middle(own.map((x) => x.peak.all)),
    }
  })
)
process.exit(0) // snarkjs keeps its threads open

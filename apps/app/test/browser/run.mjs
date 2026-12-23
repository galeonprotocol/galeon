// SPDX-License-Identifier: GPL-3.0-or-later
// Runs the app's core in Chrome with the browser prover. Needs `circuits`, and the prover's
// `build:wasm` and `build`.
//   node test/browser/run.mjs            checks it and exits
//   node test/browser/run.mjs --serve    keeps serving on port 4173, for a phone over USB
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, relative, sep } from 'node:path'
import { chromium } from 'playwright-core'
import { build } from 'vite'

const root = join(import.meta.dirname, '../..')
const site = mkdtempSync(join(tmpdir(), 'app-'))
await build({
  root: import.meta.dirname,
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  worker: { format: 'es' },
  build: { outDir: site, target: 'es2022', emptyOutDir: true },
})

// Every file the page may ask for, by address. Nothing else is served.
const files = new Map([['/', join(site, 'index.html')]])
const addFolder = (prefix, folder) => {
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    if (entry.isFile()) files.set(prefix + relative(folder, path).split(sep).join('/'), path)
  }
}
addFolder('/', site)
addFolder('/circuits/', join(root, 'public/circuits'))
addFolder('/arkworks/', join(root, '../../packages/prover/wasm/threads'))

const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' }
const headers = { 'document-isolation-policy': 'isolate-and-credentialless' }
const server = createServer((req, res) => {
  const path = files.get(req.url)
  if (!path) return res.writeHead(404).end()
  const type = types[extname(path)] ?? 'application/octet-stream'
  res.writeHead(200, { 'content-type': type, ...headers })
  res.end(readFileSync(path))
})
const serve = process.argv.includes('--serve')
await new Promise((done) => server.listen(serve ? 4173 : 0, '127.0.0.1', done))
const base = `http://localhost:${server.address().port}/`

if (serve) {
  console.log('serving', base)
} else {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    const messages = []
    page.on('console', (m) => messages.push(m.text()))
    page.on('pageerror', (e) => messages.push(String(e)))
    await page.goto(base)
    const done = await page.evaluate(() => globalThis.journey({}))
    assert.deepEqual(
      { ...done, ms: undefined },
      {
        engine: 'arkworks',
        isolated: true,
        paid: '75000000',
        balance: '0',
        stored: 0,
        ms: undefined,
      }
    )
    const wrong = page.evaluate((zkey) => globalThis.journey({ zkey }), '0'.repeat(64))
    await assert.rejects(wrong, /artifact hash/)
    assert.deepEqual(messages, [])
    console.log('journey ok', done.ms)
  } finally {
    await browser.close()
    server.close()
    rmSync(site, { recursive: true })
  }
  process.exit(0) // snarkjs keeps its threads open
}

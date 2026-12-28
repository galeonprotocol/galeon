// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the app and goes through it in Chrome, as a person would. Needs `circuits`, and the
// prover's `build:wasm` and `build`.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { texts } from '../../src/ui/texts.ts'

const root = join(import.meta.dirname, '../..')
process.chdir(root)
await build({ logLevel: 'error' })
const server = await preview({ logLevel: 'error', preview: { port: 0, strictPort: false } })
const base = `http://localhost:${server.httpServer.address().port}/`

/** The same app with a higher limit, so that the 75 USDC of the test payment count as small. */
const small = mkdtempSync(join(tmpdir(), 'galeon-app-'))
const settings = {
  name: 'higher-limit',
  transform: (code, id) =>
    id.endsWith('/src/wallet/settings.ts')
      ? 'export const SMALL_PAYMENT = 100_000_000n'
      : undefined,
}
const other = { logLevel: 'error', build: { outDir: small, emptyOutDir: true } }
await build({ ...other, plugins: [settings] })
const smallServer = await preview({ ...other, preview: { port: 0, strictPort: false } })
const smallBase = `http://localhost:${smallServer.httpServer.address().port}/`

const browser = await chromium.launch({ channel: 'chrome' })

/** Opens the app in a clean profile. `messages` collects everything the page logs. */
async function open(prepare = async () => {}, address = base) {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 } })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  const messages = []
  page.on('console', (m) => messages.push(m.text()))
  page.on('pageerror', (e) => messages.push(String(e)))
  await prepare(page)
  await page.goto(address)
  /** Waits for a screen, and checks that it says the vault is simulated and fits the width. */
  const screen = async (title) => {
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    assert.equal(await page.getByText(texts.simulated).isVisible(), true, title)
    const wide = await page.evaluate(() => {
      const { document, innerWidth } = globalThis
      return document.documentElement.scrollWidth > innerWidth
    })
    assert.equal(wide, false, title + ' is too wide')
  }
  const tap = (name) => page.getByRole('button', { name, exact: true }).click()
  const alert = (text) => page.getByRole('alert').getByText(text).waitFor()
  return { context, page, messages, screen, tap, alert }
}

/** From the first screen to an approved payment. */
async function receive({ page, screen, tap }) {
  await screen(texts.start.title)
  await tap(texts.start.create)
  await screen(texts.home.title)
  await page.getByText(texts.home.empty).waitFor()
  await tap(texts.home.receive)
  await page.getByText(texts.home.reviewing('75')).waitFor()
  assert.equal(await page.getByRole('button', { name: texts.home.withdraw }).count(), 0)
  await page.getByText(texts.home.available('75')).waitFor()
}

async function withdrawPart(app) {
  const { page, screen, tap } = app
  await tap(texts.home.withdraw)
  await screen(texts.withdraw.title)
  assert.equal(await page.getByRole('radio').first().isChecked(), true, 'all is the default')
  await page.getByLabel(texts.withdraw.part).check()
  await page.getByLabel(texts.withdraw.amount).fill('80')
  await tap(texts.withdraw.submit)
  await app.alert(texts.problems.balance)
  await page.getByLabel(texts.withdraw.amount).fill('30,50')
  const destination = await page.getByLabel(texts.withdraw.destination).inputValue()
  await tap(texts.withdraw.submit)
  await screen(texts.wait.prepare)
  await page.getByRole('progressbar').waitFor()
  await screen(texts.done.title)
  await page.getByText(texts.done.body('30,50')).waitFor()
  await page.getByText(destination).waitFor()
  await tap(texts.done.close)
  await page.getByText(texts.home.available('44,50')).waitFor()
  return destination
}

/** The connection drops while the proof is made, and comes back. */
async function withdrawRest(app, destination) {
  const { page, screen, tap, context } = app
  await tap(texts.home.withdraw)
  assert.notEqual(await page.getByLabel(texts.withdraw.destination).inputValue(), destination)
  await tap(texts.withdraw.submit)
  await screen(texts.wait.prepare)
  await context.setOffline(true)
  await screen(texts.stopped.title)
  await app.alert(texts.problems.offline)
  await context.setOffline(false)
  await tap(texts.stopped.retry)
  await screen(texts.done.title)
  await tap(texts.done.close)
  await page.getByText(texts.home.empty).waitFor()
}

async function asksBeforeClosing({ page, screen, context }) {
  const asked = page.waitForEvent('dialog')
  const reload = page.reload().catch(() => {}) // it never finishes, because the person stays
  const dialog = await asked
  assert.equal(dialog.type(), 'beforeunload')
  await dialog.dismiss()
  await screen(texts.home.title)
  await context.close()
  await reload
}

async function journey() {
  const app = await open()
  const { page, messages } = app
  const keys = []
  page.on('request', (r) => r.url().endsWith('/transact_1x1.zkey') && keys.push(r.url()))
  await receive(app)
  assert.equal(keys.length, 1, 'the download starts with the wallet')
  assert.equal(await page.evaluate(() => globalThis.crossOriginIsolated), true)
  await withdrawRest(app, await withdrawPart(app))
  assert.equal(keys.length, 1, 'the files are downloaded once')

  const kept = await page.evaluate(async () => {
    const { localStorage, sessionStorage, indexedDB, caches, document } = globalThis
    return [
      localStorage.length + sessionStorage.length,
      (await indexedDB.databases()).length + (await caches.keys()).length,
      document.cookie,
    ]
  })
  assert.deepEqual(kept, [0, 0, ''])
  assert.equal(await page.locator('#app').getAttribute('data-engine'), 'arkworks')
  assert.deepEqual(messages, [])
  await asksBeforeClosing(app)
}

/** One changed byte in the key gives another hash. The app must not prove with it. */
async function wrongFile() {
  const body = readFileSync(join(root, 'dist/circuits/transact_1x1.zkey'))
  body[body.length - 1] ^= 1
  let altered = true
  const app = await open((page) =>
    page.route('**/transact_1x1.zkey', (route) =>
      altered ? route.fulfill({ body }) : route.continue()
    )
  )
  const { page, screen, tap, messages, context } = app
  await receive(app)
  await tap(texts.home.withdraw)
  await tap(texts.withdraw.submit)
  await screen(texts.stopped.title)
  await app.alert(texts.problems.file)
  await page.getByText(texts.stopped.nothingSent).waitFor()
  altered = false
  await tap(texts.stopped.retry)
  await screen(texts.done.title)
  assert.deepEqual(messages, [])
  await context.close()
}

/** The early download fails. Nobody is told, and the withdrawal downloads the files. */
async function failedDownload() {
  const files = '**/transact_1x1.*'
  const app = await open((page) => page.route(files, (route) => route.abort()))
  const { page, screen, tap, context } = app
  await receive(app)
  assert.equal(await page.getByRole('alert').textContent(), '')
  await tap(texts.home.withdraw)
  await tap(texts.withdraw.submit)
  await screen(texts.stopped.title)
  await app.alert(texts.problems.download)
  await page.getByText(texts.stopped.nothingSent).waitFor()
  await page.unroute(files)
  await tap(texts.stopped.retry)
  await screen(texts.done.title)
  await context.close()
}

/** The early download gets no answer. The withdrawal waits for its second try, not for minutes. */
async function stalledDownload() {
  let asked = 0
  const app = await open((page) =>
    page.route('**/transact_1x1.zkey', (route) => (++asked > 1 ? route.continue() : undefined))
  )
  const { screen, tap, context } = app
  await receive(app)
  await tap(texts.home.withdraw)
  await tap(texts.withdraw.submit)
  await screen(texts.wait.prepare)
  await screen(texts.done.title)
  assert.equal(asked, 2)
  await context.close()
}

/** Safari, Firefox and in-app browsers don't isolate the page, so snarkjs has to do. */
async function ordinaryPage() {
  const app = await open((page) =>
    page.route(base, async (route) => {
      const response = await route.fetch()
      const { 'document-isolation-policy': _, ...headers } = response.headers()
      await route.fulfill({ response, headers })
    })
  )
  const { page, screen, tap, messages, context } = app
  await receive(app)
  assert.equal(await page.evaluate(() => globalThis.crossOriginIsolated), false)
  await tap(texts.home.withdraw)
  await tap(texts.withdraw.submit)
  await screen(texts.done.title)
  assert.equal(await page.locator('#app').getAttribute('data-engine'), 'snarkjs')
  assert.deepEqual(messages, [])
  await context.close()
}

/** A slow script shows a loading message, and a page that can't start says so. */
async function start() {
  const script = '**/assets/index-*.js'
  const { page, context } = await open(async (page) => {
    await page.route(script, (route) => route.abort())
  })
  await page.getByText(texts.loading).waitFor()
  await page.getByText(texts.simulated).waitFor()
  await page.unroute(script)
  await page.addInitScript(() => Object.defineProperty(globalThis, 'crypto', { value: {} }))
  await page.reload()
  await page.getByText(texts.noStart).waitFor()
  await context.close()
}

/** Small payments stay out of "Todo" until the person adds them. */
async function smallPayments() {
  const app = await open(undefined, smallBase)
  const { page, screen, tap, context } = app
  await receive(app)
  await tap(texts.home.withdraw)
  await page.getByLabel(texts.withdraw.all('0'), { exact: true }).waitFor()
  await tap(texts.withdraw.submit)
  await app.alert(texts.problems['only small'])
  await page.getByLabel(texts.withdraw.part).check()
  await page.getByLabel(texts.withdraw.amount).fill('30')
  await tap(texts.withdraw.submit)
  await app.alert(texts.problems['only small'])
  await page.getByLabel(texts.withdraw.small('75', '100')).check()
  await tap(texts.withdraw.submit)
  await screen(texts.done.title)
  await tap(texts.done.close)
  await page.getByText(texts.home.available('45')).waitFor()
  await tap(texts.home.withdraw)
  await page.getByLabel(texts.withdraw.small('45', '100')).check()
  await page.getByLabel(texts.withdraw.all('45'), { exact: true }).waitFor()
  await tap(texts.withdraw.submit)
  await screen(texts.done.title)
  await page.getByText(texts.done.body('45')).waitFor()
  await context.close()
}

/** Two payments, and the connection drops during the second: one part went out, one didn't. */
async function partSent() {
  const app = await open()
  const { page, screen, tap, context } = app
  await receive(app)
  await tap(texts.home.receive)
  await page.getByText(texts.home.available('150')).waitFor()
  await tap(texts.home.withdraw)
  await tap(texts.withdraw.submit)
  await page.getByText(texts.wait.part(2, 2)).waitFor()
  await screen(texts.wait.prepare)
  await context.setOffline(true)
  await screen(texts.stopped.title)
  await page.getByText(texts.stopped.partSent('75', '150')).waitFor()
  await page.getByText(texts.stopped.restKept).waitFor()
  assert.equal(await page.getByText(texts.stopped.nothingSent).count(), 0)
  await tap(texts.back)
  await page.getByText(texts.home.outdated).waitFor()
  assert.equal(await page.getByRole('button', { name: texts.home.withdraw }).count(), 0)
  await context.setOffline(false)
  await tap(texts.home.check)
  await page.getByText(texts.home.available('75')).waitFor()
  await context.close()
}

try {
  await Promise.all([
    journey(),
    wrongFile(),
    failedDownload(),
    stalledDownload(),
    ordinaryPage(),
    start(),
    partSent(),
    smallPayments(),
  ])
  console.log('browser test passed')
} finally {
  await browser.close()
  await server.close()
  await smallServer.close()
  rmSync(small, { recursive: true, force: true })
}
process.exit(0) // the build keeps threads open

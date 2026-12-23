// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the app and goes through it in Chrome, as a person would. Needs `circuits`, and the
// prover's `build:wasm` and `build`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { texts } from '../../src/ui/texts.ts'

const root = join(import.meta.dirname, '../..')
process.chdir(root)
await build({ logLevel: 'error' })
const server = await preview({ logLevel: 'error', preview: { port: 0, strictPort: false } })
const base = `http://localhost:${server.httpServer.address().port}/`
const browser = await chromium.launch({ channel: 'chrome' })

/** Opens the app in a clean profile. `messages` collects everything the page logs. */
async function open(prepare = async () => {}) {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 } })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  const messages = []
  page.on('console', (m) => messages.push(m.text()))
  page.on('pageerror', (e) => messages.push(String(e)))
  await prepare(page)
  await page.goto(base)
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

async function journey() {
  const app = await open()
  const { page, screen, tap, messages, context } = app
  await receive(app)
  assert.equal(await page.evaluate(() => globalThis.crossOriginIsolated), true)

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

  // The connection drops while the proof is made, and comes back.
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

  const asked = page.waitForEvent('dialog')
  const reload = page.reload().catch(() => {}) // it never finishes, because the person stays
  const dialog = await asked
  assert.equal(dialog.type(), 'beforeunload')
  await dialog.dismiss()
  await screen(texts.home.title)
  await context.close()
  await reload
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

try {
  await Promise.all([journey(), wrongFile(), ordinaryPage()])
  console.log('browser test passed')
} finally {
  await browser.close()
  await server.close()
}
process.exit(0) // the build keeps threads open

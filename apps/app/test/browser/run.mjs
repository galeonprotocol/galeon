// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the app and goes through it in Chrome, as a person would, against the network in
// network.ts. Needs the download of packages/circuits and the prover's `build:wasm` and `build`.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { APP_HEADERS } from '../../scripts/lib/hosting.ts'
import { keyFile } from '../../scripts/lib/keys.ts'
import { en } from '../../src/ui/texts/en.ts'
import { es } from '../../src/ui/texts/es.ts'
import { testDeployment } from './deployment.ts'
import { decodeCode } from '@galeon/wallet-core'
import { EXPLORER, fund, otherAccount, pay, sendStraight, testNetwork } from './network.ts'
import { receiveAndActivity } from './receive-activity.mjs'
import { screenReader } from './screen-reader.mjs'

/** The texts as people read them, without the marks for line breaks. */
const read = (value) => {
  if (typeof value === 'string') return value.replaceAll(' | ', ' ')
  if (typeof value === 'function') return (...args) => read(value(...args))
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, read(inner)]))
}
const texts = read(es)
const english = read(en)

const root = join(import.meta.dirname, '../..')
process.chdir(root)
const dist = mkdtempSync(join(tmpdir(), 'galeon-app-'))
const config = (outDir, ...plugins) => ({
  ...{ mode: 'browser-test', logLevel: 'error', plugins: [testNetwork(), ...plugins] },
  ...{
    build: { outDir, emptyOutDir: true },
    preview: { port: 0, strictPort: false, headers: APP_HEADERS },
  },
})
const portOf = (server) => server.httpServer.address().port
await build(config(dist))
const server = await preview(config(dist))
const first = await fetch(`http://localhost:${portOf(server)}/`)
for (const [name, value] of Object.entries(APP_HEADERS)) {
  assert.equal(first.headers.get(name), value)
}

/** The same app with a higher limit, so that the 75 USDC of the test payment count as small. */
const small = mkdtempSync(join(tmpdir(), 'galeon-app-'))
const settings = {
  name: 'higher-limit',
  transform: (code, id) =>
    id.endsWith('/src/wallet/settings.ts')
      ? 'export const SMALL_PAYMENT = 100_000_000n'
      : undefined,
}
await build(config(small, settings))
const smallServer = await preview(config(small))

const browser = await chromium.launch({ channel: 'chrome' })

/** Chrome finds `*.localhost` by itself. Node asks the system, which may not know it. */
const direct = (route) => {
  const url = new URL(route.request().url())
  const { host } = url
  url.hostname = '127.0.0.1'
  return { url: url.href, headers: { ...route.request().headers(), host } }
}

/** An address that nobody used before. */
const newAddress = () => '0x' + randomBytes(20).toString('hex')

let opened = 0

/**
 * Opens the app in a clean profile, on a network of its own. `messages` collects everything the
 * page logs, except that the connection was cut, which the scenarios do on purpose. With `before`,
 * it is another visit from the same device, and only what the browser stored is left.
 */
async function open(prepare = async () => {}, port = portOf(server), options = {}, before) {
  const host = before?.host ?? `n${++opened}.localhost:${port}`
  const t = options.locale && options.locale !== 'es-CO' ? english : texts
  const context =
    before?.context ??
    (await browser.newContext({
      viewport: { width: 360, height: 640 },
      locale: 'es-CO',
      ...options,
    }))
  const page = await context.newPage()
  page.setDefaultTimeout(120_000)
  const messages = []
  /** Everything the page asked for, with what it sent. */
  const requests = []
  page.on('request', (r) => requests.push(`${r.url()} ${r.postData() ?? ''}`))
  const cut = /ERR_INTERNET_DISCONNECTED/
  page.on('console', (m) => cut.test(m.text()) || messages.push(m.text()))
  page.on('pageerror', (e) => messages.push(String(e)))
  await prepare(page, `http://${host}/`)
  await page.goto(`http://${host}/`)
  /** Waits for a screen, and checks that it says this is a test network and fits the width. */
  const marks = new Set()
  const screen = async (title, { testNetwork } = t) => {
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    const mark = await page.locator('.engraving > div').evaluate((e) => e.offsetWidth)
    if (mark) marks.add(mark)
    assert.equal(await page.getByText(testNetwork).isVisible(), true, title)
    // The page clips what sticks out, so each part is measured.
    const wide = await page.evaluate(() =>
      [
        ...globalThis.document.querySelectorAll(
          '.body, main, main :not(.unseen, .unseen *), .actions, .dock'
        ),
      ]
        .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.className || e.tagName)
    )
    assert.deepEqual(wide, [], title + ' is too wide')
    // Text is trimmed to its letters, so texts that touch are already on top of each other.
    const crowded = await page.evaluate(() => {
      const texts = [
        ...globalThis.document.querySelectorAll(
          'main :is(h1, h2, p, .panel, .options):not(.unseen)'
        ),
      ]
      const boxes = texts.map((e) => [e, e.getBoundingClientRect()]).filter(([, b]) => b.height)
      return boxes
        .filter(([e, box], i) => {
          const [before, above] = boxes[i - 1] ?? []
          return above && !before.contains(e) && box.top >= above.top && box.top < above.bottom + 8
        })
        .map(([e]) => e.textContent)
    })
    assert.deepEqual(crowded, [], title + ' has crowded text')
  }
  /** Waits until the sky stops, this many screens below the night. */
  const sky = (screens) =>
    page.waitForFunction((goal) => {
      const { document, getComputedStyle, DOMMatrix, innerHeight } = globalThis
      const { transform } = getComputedStyle(document.querySelector('.sky'))
      return Math.abs(new DOMMatrix(transform).m42 + goal * innerHeight) < 1
    }, screens)
  const tap = (name) => page.getByRole('button', { name, exact: true }).click()
  /** Something counts only if the whole of it can be seen. */
  const inView = async (element, name) => {
    const share = await element.evaluate((e) => {
      const look = (done) => new globalThis.IntersectionObserver(([x]) => done(x)).observe(e)
      return new Promise(look).then((x) => x.intersectionRatio)
    })
    assert.ok(share > 0.99, `${name} is hidden: ${share}`)
  }
  const seen = (text) => inView(page.locator('.problem', { hasText: text }), text)
  const alert = async (text) => {
    await page.getByRole('alert').getByText(text).waitFor()
    await seen(text)
  }
  /** The balance is covered until the person asks for it. */
  const balance = async (amount) => {
    const shown = page.getByRole('button', { name: t.home.hideLabel })
    if (!(await shown.isVisible())) await tap(t.home.showLabel)
    await page.getByRole('main').getByText(t.usdc(amount), { exact: true }).waitFor()
  }
  /** From the amount to the address. An amount that gives a clue takes a second decision. */
  const choose = async (amount) => {
    await tap(t.withdraw.nextWith(amount))
    const keep = page.getByRole('button', { name: t.privacy.keep, exact: true })
    const heading = page.getByRole('heading', { name: t.withdraw.destination(amount), exact: true })
    await keep.or(heading).waitFor()
    if (await keep.isVisible()) await keep.click()
    await screen(t.withdraw.destination(amount))
  }
  /** From the amount to the review, with what is chosen by default. */
  const review = async (amount) => {
    await choose(amount)
    const address = page.getByRole('textbox')
    if (!(await address.inputValue())) await address.fill(newAddress())
    await tap(t.withdraw.next)
    await screen(t.withdraw.review)
  }
  const withdrawAll = async (amount) => {
    await tap(t.home.withdraw)
    await screen(t.withdraw.title)
    await review(amount)
    await tap(t.withdraw.submit(amount))
  }
  /** The address in the code that the person shares. Goes to its screen and back home. */
  const address = async () => {
    await tap(t.receive.open)
    await screen(t.receive.title)
    const code = await page.locator('.groups').textContent()
    await tap(t.dock.back)
    await screen(t.home.title)
    return '0x' + decodeCode(code, 31337n).toString(16).padStart(40, '0')
  }
  /** Makes a wallet as a person with paper does. Returns its words. */
  const create = async () => {
    await tap(t.start.create)
    await screen(t.words.title)
    const words = await page.locator('.words strong').allTextContents()
    assert.equal(words.length, 12)
    await tap(t.words.copied)
    await answer(words)
    await tap(t.words.confirm)
    return words
  }
  /** Writes the words the app asks for. */
  const answer = async (words) => {
    await screen(t.words.checkTitle)
    const fields = page.getByRole('textbox')
    assert.equal(await fields.count(), 3)
    for (const field of await fields.all()) {
      await field.fill(words[Number((await field.getAttribute('name')).split('-')[1]) - 1])
    }
  }
  /** Comes back with these words, from the first screen. */
  const comeBack = async (words) => {
    await screen(t.start.title)
    await tap(t.words.comeBack)
    await screen(t.words.restoreTitle)
    await page.getByRole('textbox').fill(words)
    await tap(t.words.open)
  }
  /** Pays the person on the screen. Returns what approves the payment. */
  const paid = async (value = 75_000_000n) => pay(host, await address(), value)
  const funded = async () => fund(host, await address())
  const straight = async (value) => sendStraight(host, await address(), value)
  return {
    context,
    host,
    funded,
    straight,
    page,
    messages,
    screen,
    tap,
    alert,
    balance,
    marks,
    seen,
    inView,
    address,
    sky,
    choose,
    review,
    withdrawAll,
    paid,
    create,
    answer,
    comeBack,
    requests,
    t,
  }
}

/** From the first screen to an approved payment. Returns the words of the wallet. */
async function receive({ page, screen, create, balance, paid, t }) {
  await screen(t.start.title)
  const words = await create()
  await screen(t.home.title)
  await page.getByText(t.home.empty).waitFor()
  await screen(t.home.title)
  const approve = await paid()
  await page.getByText(t.home.reviewing.split('. ')[0]).waitFor()
  assert.equal(await page.getByRole('button', { name: t.home.withdraw, exact: true }).count(), 0)
  await approve()
  await page.getByText(t.home.ready).waitFor()
  assert.equal(await page.getByText(t.usdc('75')).count(), 0, 'the balance starts covered')
  await balance('75')
  return words
}

async function withdrawPart(app, other) {
  const { page, screen, tap } = app
  await app.sky(0)
  await tap(texts.home.withdraw)
  await screen(texts.withdraw.title)
  await app.sky(2)
  assert.equal(await page.getByRole('radio').first().isChecked(), true, 'all is the default')
  await page.getByLabel(texts.withdraw.part).check()
  await tap(texts.withdraw.next)
  await app.alert(texts.problems.amount.split('. ')[0])
  await page.getByLabel(texts.withdraw.amount).fill('all')
  await tap(texts.withdraw.next)
  await app.alert(texts.problems.amount.split('. ')[0])
  await page.getByLabel(texts.withdraw.amount).fill('80')
  await tap(texts.withdraw.nextWith('80'))
  await app.alert(texts.problems.balance.split('. ')[0])
  await page.getByLabel(texts.withdraw.amount).fill('30,50')
  await page.getByText(texts.usdc('44,50')).waitFor()
  // The keyboard takes half of the screen, and the button has to stay above it.
  const { width, height } = page.viewportSize()
  for (const left of [height - 100, height - 200, 341]) {
    await page.setViewportSize({ width, height: left }) // some keyboards open little by little
    await page.waitForTimeout(50)
  }
  assert.equal(await page.getByRole('navigation').isVisible(), false, 'the tools make room')
  const button = page.getByRole('button', { name: texts.withdraw.nextWith('30,50') })
  await page.waitForTimeout(100)
  const { y, height: tall } = await button.boundingBox()
  assert.ok(y + tall <= 341, 'the button is behind the keyboard')
  await app.inView(page.getByLabel(texts.withdraw.amount), 'the field above the keyboard')
  await page.getByLabel(texts.withdraw.amount).press('Enter')
  await page.setViewportSize({ width, height })
  await screen(texts.withdraw.destination('30,50'))
  await tap(texts.withdraw.next)
  await app.alert(texts.problems.address.split('. ')[0])
  await page.getByRole('textbox').fill('0x12')
  await tap(texts.withdraw.next)
  await app.alert(texts.problems.address.split('. ')[0])
  // The same mistake again brings the message back into view.
  await page.setViewportSize({ width, height: 400 })
  await page.getByRole('main').evaluate((e) => e.scrollTo(0, 0))
  await tap(texts.withdraw.next)
  await app.alert(texts.problems.address.split('. ')[0])
  await page.setViewportSize({ width, height })
  // Another Galeon account can't use money that arrives this way. This one is registered.
  await page.getByRole('textbox').fill(other)
  await tap(texts.withdraw.next)
  for (const part of texts.problems['account address'].split('. ')) await app.alert(part)
  await page.getByText(texts.withdraw.where).click()
  for (const part of texts.withdraw.whereAnswer.split('. ')) await page.getByText(part).waitFor()
  await page.getByRole('textbox').fill(newAddress())
  // The button that sends the money comes up in the same place, and the second tap must miss it.
  await page.getByRole('button', { name: texts.withdraw.next, exact: true }).dblclick()
  await screen(texts.withdraw.review)
  await page.waitForTimeout(300)
  await screen(texts.withdraw.review)
  // A short screen without a keyboard keeps the way back, because the other button sends the money.
  await page.setViewportSize({ width: 320, height: 454 })
  const back = page.getByRole('button', { name: texts.dock.back, exact: true })
  await app.inView(back, 'the way back on a short screen')
  await page.setViewportSize({ width, height })
  // Going back keeps what was chosen.
  await tap(texts.dock.back)
  await tap(texts.dock.back)
  assert.equal(await page.getByLabel(texts.withdraw.amount).inputValue(), '30,50')
  await app.review('30,50')
  await showsWhatIsPublic(app, '30,50')
  const destination = await reviewed(page)
  await tap(texts.withdraw.submit('30,50'))
  await screen(texts.wait.prepare)
  await page.getByRole('progressbar').waitFor()
  await screen(texts.done.title)
  await page.getByText(texts.usdc('30,50')).waitFor()
  await page.getByText(texts.usdc('44,50')).waitFor()
  assert.equal(await fullAddress(page), destination)
  await tap(texts.done.close)
  await app.balance('44,50')
  return destination
}

/** The card before the button: what shows, what doesn't, and the count, all in words. */
async function showsWhatIsPublic({ page, t }, amount) {
  const card = page.locator('.public')
  await card.getByRole('heading', { name: t.privacy.title }).waitFor()
  const lines = await card.locator('.line').allInnerTexts()
  const shown = lines.map((line) =>
    line
      .replaceAll('\u00a0', ' ')
      .split(/\n+/)
      .map((x) => x.trim())
  )
  const { from, deducible, origin, to, public: seen, amount: name, time } = t.privacy
  const address = await card.getByText(WHOLE).textContent()
  assert.deepEqual(shown, [
    [from, deducible, origin],
    [to, seen, address],
    [name, seen, t.usdc(amount)],
    [time, seen],
  ])
  // One payment arrived on this network, so there is no other.
  await card.getByText(t.privacy.others(0).split('. ')[0]).waitFor()
  await card.getByText(t.privacy.notYet).waitFor()
  const [bottom, top] = await page.evaluate(() => {
    const box = (x) => globalThis.document.querySelector(x).getBoundingClientRect()
    return [box('.public').bottom, box('.actions').top]
  })
  assert.ok(top >= bottom, 'the button covers the card')
}

const WHOLE = /^0x[0-9a-f]{40}$/
/** The review shows the whole address, for the last look before the money leaves. */
const reviewed = (page) => page.getByRole('main').getByText(WHOLE).textContent()
/** Afterwards only the start and the end show at first. */
async function fullAddress(page) {
  await page.getByText(/^0x[0-9a-f]{4}…[0-9a-f]{4}$/).waitFor()
  await page.getByRole('button', { name: texts.address.all }).click()
  const address = await page.getByText(WHOLE).textContent()
  return address
}

/**
 * Cuts the connection once a proof is made and before it is sent, after `sent` other parts. It
 * counts questions and not time, because a busy computer could finish first. Each read asks once
 * for the finalized block. The app reads the vault to plan, to prove and before it sends, and for
 * each part sent also after it. `meanwhile` runs while the app waits for that last answer.
 */
async function cutAfterProof({ page, context }, sent = 0, meanwhile = async () => {}) {
  let left = 2 + 3 * sent
  await page.route('**/test/rpc', async (route) => {
    const read = route.request().postData()?.includes('"finalized"')
    if (!read || left-- !== 0) return route.continue()
    // This question waits until the connection is down, so the app can't get past it.
    await meanwhile()
    await context.setOffline(true)
    await route.abort('internetdisconnected')
  })
}

/** The connection drops while the proof is made, and comes back. */
async function withdrawRest(app, destination) {
  const { page, screen, tap, context } = app
  await tap(texts.home.withdraw)
  // It is all that is left of a single payment, and the app says so once.
  const keep = page.getByRole('button', { name: texts.privacy.keep, exact: true })
  await tap(texts.withdraw.nextWith('44,50'))
  for (const part of [texts.privacy.everything, texts.privacy.clue]) await app.seen(part)
  assert.equal(await page.getByText(texts.privacy.same).count(), 0)
  await page.waitForTimeout(600) // a tap right after the warning doesn't count
  await tap(texts.privacy.change)
  await page.getByLabel(texts.withdraw.amount).waitFor()
  assert.equal(await page.getByLabel(texts.withdraw.amount).inputValue(), '')
  await page.getByLabel(texts.withdraw.all('44,50'), { exact: true }).check()
  await tap(texts.withdraw.nextWith('44,50'))
  await keep.click()
  await screen(texts.withdraw.destination('44,50'))
  await tap(texts.dock.back)
  await tap(texts.withdraw.nextWith('44,50'))
  await screen(texts.withdraw.destination('44,50'))
  // The vault refuses its own address, so the app says so before it proves anything.
  await page.getByRole('textbox').fill(testDeployment.network.vault)
  await tap(texts.withdraw.next)
  await app.alert(texts.problems['vault address'])
  // The same address again takes a second decision.
  await page.getByRole('textbox').fill(destination)
  await tap(texts.withdraw.next)
  await page.getByText(texts.withdraw.used.split('. ')[0]).waitFor()
  await page.waitForTimeout(600) // a tap right after the warning doesn't count
  await tap(texts.withdraw.change)
  assert.equal(await page.getByRole('textbox').inputValue(), '')
  await page.getByRole('textbox').fill(destination)
  await tap(texts.withdraw.next)
  await tap(texts.withdraw.repeat)
  await screen(texts.withdraw.review)
  // It was said once, so the same address goes on now.
  await tap(texts.dock.back)
  await tap(texts.withdraw.next)
  await screen(texts.withdraw.review)
  await tap(texts.dock.back)
  await page.getByRole('textbox').fill(newAddress())
  await tap(texts.withdraw.next)
  await screen(texts.withdraw.review)
  assert.notEqual(await reviewed(page), destination)
  await cutAfterProof(app)
  await tap(texts.withdraw.submit('44,50'))
  await screen(texts.wait.prepare)
  await screen(texts.stopped.title)
  await app.alert(texts.problems.offline)
  await page.getByText(texts.stopped.nothingSent.split('. ')[0]).waitFor()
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

const LOGS = `galeon-public-logs/31337/${testDeployment.network.vault}`

/**
 * The copy of the vault's logs is what the node tells anyone who asks, and nothing else: the same
 * logs, with the same fields, of the same blocks.
 */
async function storesPublicLogs(page) {
  const look = () =>
    page.evaluate(async (name) => {
      const answer = (request) =>
        new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const names = (await globalThis.indexedDB.databases()).map((x) => x.name)
      if (!names.includes(name)) return { names, stores: [], pieces: [] }
      const db = await answer(globalThis.indexedDB.open(name))
      const stores = [...db.objectStoreNames]
      const pieces = await answer(db.transaction('pieces').objectStore('pieces').getAll())
      db.close()
      return { names, stores, pieces }
    }, LOGS)
  let kept = await look()
  const hasLogs = ({ pieces }) => pieces.some(({ logs }) => logs !== '[]')
  for (let i = 0; i < 50 && !hasLogs(kept); i++) {
    await page.waitForTimeout(100)
    kept = await look()
  }
  const { pieces, ...rest } = kept
  assert.deepEqual(rest, { names: [LOGS], stores: ['pieces'] })
  assert.equal(pieces[0].from, testDeployment.network.startBlock)
  for (const { from, to, hash, sum, logs, ...more } of pieces) {
    assert.deepEqual(more, {})
    assert.match(sum, /^[0-9a-f]{64}$/)
    const ask = (method, params) =>
      page.evaluate(
        async (body) => {
          const response = await globalThis.fetch('/test/rpc', { method: 'POST', body })
          return (await response.json()).result
        },
        JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      )
    const hex = (n) => '0x' + n.toString(16)
    const { vault: address } = testDeployment.network
    const found = []
    for (let start = from; start <= to; start += 50_000) {
      const end = Math.min(to, start + 49_999)
      const range = { address, fromBlock: hex(start), toBlock: hex(end) }
      found.push(...(await ask('eth_getLogs', [range])))
    }
    assert.deepEqual(JSON.parse(logs), found)
    assert.equal('0x' + hash, (await ask('eth_getBlockByNumber', [hex(to), false])).hash)
    // The same for every visitor who got that far.
    assert.equal(to % 50_000, 0)
  }
  assert.ok(hasLogs(kept))
}

/**
 * Everything the browser keeps for the app is the copy of the public logs and these circuit files,
 * byte for byte as published. The name of each one is its hash, and nothing else comes with it.
 */
async function storesOnly(page, files) {
  await storesPublicLogs(page)
  const sha256 = (name) =>
    createHash('sha256')
      .update(readFileSync(keyFile(name)))
      .digest('hex')
  const pinned = files.map(sha256).sort()
  const look = () =>
    page.evaluate(async () => {
      const { localStorage, sessionStorage, caches, document, navigator, crypto } = globalThis
      const folder = await navigator.storage.getDirectory()
      const workers = await navigator.serviceWorker.getRegistrations()
      const others = [
        ...Object.entries(localStorage),
        ...Object.entries(sessionStorage),
        ...(document.cookie ? [document.cookie] : []),
        ...(await Array.fromAsync(folder.keys())),
        ...workers.map((x) => x.scope),
      ]
      const found = []
      for (const name of await caches.keys()) {
        const cache = await caches.open(name)
        for (const request of await cache.keys()) {
          const reply = await cache.match(request)
          const headers = [...request.headers, ...reply.headers].map(String)
          const digest = await crypto.subtle.digest('SHA-256', await reply.arrayBuffer())
          const hash = new Uint8Array(digest).toHex()
          found.push({ in: name, name: request.url, hash, headers })
        }
      }
      return { others, found: found.sort((a, b) => (a.hash < b.hash ? -1 : 1)) }
    })
  // The last file may still be on its way to storage.
  let kept = await look()
  for (let i = 0; i < 50 && kept.found.length < pinned.length; i++) {
    await page.waitForTimeout(100)
    kept = await look()
  }
  const wanted = pinned.map((hash) => ({
    in: 'galeon-circuit-files',
    name: `https://circuit-files.invalid/${hash}`,
    ...{ hash, headers: [] },
  }))
  assert.deepEqual(kept, { others: [], found: wanted })
}

const bare = (word) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/**
 * Whether two words of the phrase are next to each other in the address, the title, the page, its
 * fields, what it logged or what it sent. One alone can be there by chance, such as "method".
 */
async function hasWords({ page, messages, requests }, words) {
  const places = await page.evaluate(() => {
    const { document, location, history, NodeFilter } = globalThis
    const values = [...document.querySelectorAll('input, textarea')].map((e) => e.value)
    const texts = []
    const walker = document.createTreeWalker(document, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) texts.push(walker.currentNode.data)
    return [
      ...[location.href, document.title, JSON.stringify(history.state)],
      // Between two words there is a number, as in the list, or nothing, as in the fields.
      ...[values.join('\n'), texts.join('\n'), document.documentElement.outerHTML],
    ]
  })
  // Spaces and accents of an address come encoded.
  const decode = (x) =>
    x.replace(/(%[0-9a-f]{2})+/gi, (code) => Buffer.from(code.replaceAll('%', ''), 'hex'))
  const text = [...places, ...messages, ...requests].map((x) => bare(decode(x))).join('\n')
  const pairs = words.slice(1).map((word, i) => `${bare(words[i])}[^a-z]+${bare(word)}`)
  return new RegExp(`\\b(${pairs.join('|')})\\b`).test(text)
}
const keepsSecret = async (app, words) =>
  assert.equal(await hasWords(app, words), false, 'a word got out')
const WITHDRAWAL = ['transact_1x1.wasm', 'transact_1x1.zkey']
const RETURN = ['ragequit.wasm', 'ragequit.zkey']

/** First block of each request for logs that a page makes. */
function pagesAsked(page) {
  const asked = []
  page.on('request', (request) => {
    if (!request.url().endsWith('/test/rpc')) return
    const { method, params } = request.postDataJSON()
    if (method === 'eth_getLogs') asked.push(Number(params[0].fromBlock))
  })
  return asked
}

/**
 * The page was closed and is opened again. The files and the public logs are still there, and the
 * words bring the wallet back.
 */
async function nextVisit() {
  const first = await open()
  const words = await receive(first)
  await first.withdrawAll('75')
  await first.screen(texts.done.title)
  await storesOnly(first.page, WITHDRAWAL)
  await keepsSecret(first, words)
  await first.page.close()
  const asked = []
  let logs = []
  const second = await open(
    async (page) => {
      logs = pagesAsked(page)
      const cdp = await first.context.newCDPSession(page)
      await cdp.send('Network.clearBrowserCache')
      await page.route('**/circuits/**', (route) => {
        asked.push(route.request().url())
        return route.abort()
      })
    },
    undefined,
    undefined,
    first
  )
  await second.comeBack(words.join(' '))
  await second.screen(texts.home.title)
  await second.page.getByText(texts.home.empty).waitFor()
  await (
    await second.paid()
  )()
  await second.balance('75')
  await second.withdrawAll('75')
  await second.screen(texts.done.title)
  assert.deepEqual(asked, [], 'no circuit file is downloaded again')
  assert.ok(logs.length > 0 && Math.min(...logs) > 1, 'no log is read again')
  assert.deepEqual(second.messages, [])
  await storesOnly(second.page, WITHDRAWAL)
  await keepsSecret(second, words)
  await second.context.close()
}

/** The words as a first-time user meets them: wrong answers, another look, and a lost connection. */
async function newWords() {
  const app = await open()
  const { page, screen, tap, context } = app
  const t = texts.words
  const registered = () => app.requests.filter((r) => r.includes('/test/relay')).length
  await screen(texts.start.title)
  await tap(texts.start.create)
  await screen(t.title)
  const list = page.locator('.words')
  assert.equal(await list.getAttribute('translate'), 'no')
  assert.equal(await list.getAttribute('lang'), 'es')
  const words = await page.locator('.words strong').allTextContents()
  assert.equal(await hasWords(app, words), true, 'the check finds words that show')
  // All of them show together, so that nobody misses the last ones.
  await page.setViewportSize({ width: 360, height: 800 })
  await app.inView(list, 'the list of words')
  await page.setViewportSize({ width: 360, height: 640 })
  assert.equal(await page.getByRole('button', { name: texts.dock.exit }).count(), 0)
  // The app's language changes, and the words on the paper are still right.
  await tap(texts.dock.otherLanguage)
  await page.locator('html[lang=en]').waitFor()
  assert.deepEqual(await page.locator('.words strong').allTextContents(), words)
  await tap(english.dock.otherLanguage)
  await page.getByRole('button', { name: t.copied, exact: true }).dblclick()
  await screen(t.checkTitle)
  await page.waitForTimeout(600)
  assert.equal(await page.getByRole('alert').textContent(), '', 'a second tap does no harm')
  await keepsSecret(app, words)
  const field = page.getByRole('textbox').first()
  await unassisted(field)
  await tap(t.confirm)
  await app.alert(t.wrong('', true).split('. ')[1])
  await app.answer(words)
  await field.fill('zzz')
  // The keyboard takes half of the screen, and the button has to stay above it.
  await page.setViewportSize({ width: 360, height: 341 })
  await page.waitForTimeout(100)
  await app.inView(field, 'the field above the keyboard')
  await app.inView(page.getByRole('button', { name: t.confirm }), 'the button')
  await page.setViewportSize({ width: 360, height: 640 })
  await tap(t.confirm)
  await app.alert(t.wrong('', false).split('. ')[1])
  assert.equal(await field.getAttribute('aria-invalid'), 'true')
  await tap(t.again)
  await screen(t.title)
  assert.deepEqual(await page.locator('.words strong').allTextContents(), words)
  await tap(t.copied)
  await app.answer(words)
  await context.setOffline(true)
  assert.equal(registered(), 0, 'nothing is registered before the words are checked')
  await page.getByRole('textbox').last().press('Enter')
  await screen(t.checkedTitle)
  await app.alert(texts.problems.offline)
  await context.setOffline(false)
  await tap(t.retry)
  await screen(texts.home.title)
  assert.equal(registered(), 1)
  await keepsSecret(app, words)
  await context.close()
}

/** Keyboards and browsers neither correct nor remember what is written in this field. */
async function unassisted(field) {
  const names = ['autocomplete', 'autocorrect', 'autocapitalize', 'spellcheck', 'translate']
  const values = await Promise.all(names.map((name) => field.getAttribute(name)))
  assert.deepEqual(values, ['off', 'off', 'none', 'false', 'no'])
}

/** Closes the wallet and comes back, first on the same device and then on another one in English. */
async function comingBack() {
  const app = await open()
  const { page, screen, tap, context, host } = app
  const t = texts.words
  const words = await receive(app)
  const address = (await app.address()).slice(2)
  const someoneElse = (await otherAccount(host)).slice(2)
  await tap(texts.home.withdraw)
  await page.getByLabel(texts.withdraw.part).check()
  await page.getByLabel(texts.withdraw.amount).fill('30')
  await app.review('30')
  await tap(texts.withdraw.submit('30'))
  await screen(texts.done.title)
  await tap(texts.done.close)
  await app.balance('45')
  await tap(texts.dock.exit)
  await page.getByText(texts.exit.body.split('. ')[0]).waitFor()
  await tap(texts.exit.leave)
  // Making the wallet named it, so a question about it would show below.
  assert.ok(app.requests.some((request) => request.includes(address)))
  app.requests.length = 0

  const typed = words.map((word, i) => `${i + 1}. ${bare(word).toUpperCase()}`)
  await app.comeBack('')
  await app.alert(t.empty)
  const field = page.getByRole('textbox')
  await unassisted(field)
  const refused = async (text, why) => {
    await field.fill(text)
    await tap(t.open)
    await app.alert(why)
  }
  // Enter after a word starts a new line, as in a list, and only the last one opens the wallet.
  await field.fill('')
  await field.pressSequentially('uno')
  await field.press('Enter')
  assert.equal(await field.inputValue(), 'uno\n')
  const many = Array.from({ length: 12 }, () => 'zzz').join(' ')
  await field.fill(many)
  assert.equal(await hasWords(app, ['zzz', 'zzz']), true, 'the check finds words in a field')
  await field.press('Enter')
  await app.alert(t.more('9'))
  await refused(typed.with(4, 'zzz').join(' '), t.unknown('5\u00a0«zzz»', false).split('. ')[0])
  await refused(typed.slice(1).join(' '), t.count('11').split('. ')[0])
  await refused('ábaco '.repeat(12), t.mismatch.split('. ')[0])
  await refused('ábaco '.repeat(11) + 'abierto', t.noWallet.split('. ')[0])
  await context.setOffline(true)
  await refused(typed.join('\n'), t.offline.split('. ')[0])
  await context.setOffline(false)
  await page.getByRole('button', { name: t.open }).dblclick()
  await screen(texts.home.title)
  await app.balance('45')
  // Every question until here was the same for everyone.
  assert.ok(app.requests.length > 0)
  for (const request of app.requests.filter((r) => r.includes(address)))
    assert.ok(request.includes(someoneElse), `it names one person: ${request}`)
  await app.withdrawAll('45')
  await screen(texts.done.title)
  await storesOnly(page, WITHDRAWAL)
  await keepsSecret(app, words)
  await context.close()

  const wide = { locale: 'en-US', viewport: { width: 1280, height: 760 } }
  const other = await open(undefined, undefined, wide, { host })
  await other.comeBack(words.join(' '))
  await other.screen(english.home.title)
  await other.page.getByText(english.home.empty).waitFor()
  assert.equal((await other.address()).slice(2), address)
  await keepsSecret(other, words)
  await other.context.close()
}

/** The browser refuses all storage, as some do in private windows. Nobody notices. */
async function noStorage() {
  const block = (name) =>
    `Object.defineProperty(globalThis, '${name}', { get() { throw new Error('blocked') } });`
  const blocked = block('caches') + block('indexedDB')
  let workers = 0
  const app = await open(async (page) => {
    await page.addInitScript(blocked)
    await page.route('**/assets/worker-*.js', async (route) => {
      workers++
      const response = await route.fetch(direct(route))
      await route.fulfill({ response, body: blocked + (await response.text()) })
    })
  })
  await receive(app)
  await app.withdrawAll('75')
  await app.screen(texts.done.title)
  await assert.rejects(
    app.page.evaluate(() => globalThis.caches.keys()),
    /blocked/
  )
  assert.ok(workers > 0, 'the worker is blocked too')
  assert.deepEqual(app.messages, [])
  await app.context.close()
}

async function journey() {
  const app = await open()
  const { page, messages } = app
  const keys = []
  page.on('request', (r) => r.url().endsWith('/transact_1x1.zkey') && keys.push(r.url()))
  const other = await otherAccount(app.host)
  await receive(app)
  assert.equal(keys.length, 1, 'the download starts with the wallet')
  assert.equal(await page.evaluate(() => globalThis.crossOriginIsolated), true)
  await withdrawRest(app, await withdrawPart(app, other))
  assert.equal(keys.length, 1, 'the files are downloaded once')
  assert.equal(app.marks.size, 1, `the engraving changes size: ${[...app.marks]}`)

  await storesOnly(page, WITHDRAWAL)
  assert.equal(await page.locator('#app').getAttribute('data-engine'), 'arkworks')
  assert.deepEqual(messages, [])
  await asksBeforeClosing(app)
}

/** One changed byte in the key gives another hash. The app must not prove with it. */
async function wrongFile() {
  const body = readFileSync(keyFile('transact_1x1.zkey'))
  body[body.length - 1] ^= 1
  let altered = true
  const app = await open((page) =>
    page.route('**/transact_1x1.zkey', (route) =>
      altered ? route.fulfill({ body }) : route.continue()
    )
  )
  const { page, screen, tap, messages, context } = app
  await receive(app)
  await app.withdrawAll('75')
  await screen(texts.stopped.title)
  await app.alert(texts.problems.file)
  await page.getByText(texts.stopped.nothingSent.split('. ')[0]).waitFor()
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
  await app.withdrawAll('75')
  await screen(texts.stopped.title)
  await app.alert(texts.problems.download)
  await page.getByText(texts.stopped.nothingSent.split('. ')[0]).waitFor()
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
  const { screen, context } = app
  await receive(app)
  await app.withdrawAll('75')
  await screen(texts.wait.prepare)
  await screen(texts.done.title)
  assert.equal(asked, 2)
  await context.close()
}

/** Safari, Firefox and in-app browsers don't isolate the page, so snarkjs has to do. */
async function ordinaryPage() {
  const app = await open((page, address) =>
    page.route(address, async (route) => {
      const response = await route.fetch(direct(route))
      const { 'document-isolation-policy': _, ...headers } = response.headers()
      await route.fulfill({ response, headers })
    })
  )
  const { page, screen, messages, context } = app
  await receive(app)
  assert.equal(await page.evaluate(() => globalThis.crossOriginIsolated), false)
  await app.withdrawAll('75')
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
  await page.getByText(texts.testNetwork).waitFor()
  await page.unroute(script)
  await page.addInitScript(() => Object.defineProperty(globalThis, 'crypto', { value: {} }))
  await page.reload()
  await page.getByText(texts.noStart).waitFor()
  await context.close()
}

/** Small payments stay out of "Todo" until the person adds them. On a phone on its side, where the buttons don't fit and have to scroll. */
async function smallPayments() {
  const app = await open(undefined, portOf(smallServer), {
    viewport: { width: 568, height: 320 },
    locale: 'es-CO',
  })
  const { page, screen, tap, context } = app
  const refused = () => app.alert(texts.problems['only small'].split('. ')[0])
  await receive(app)
  await tap(texts.home.withdraw)
  await page.getByLabel(texts.withdraw.all('0'), { exact: true }).waitFor()
  await tap(texts.withdraw.next)
  await refused()
  await page.getByLabel(texts.withdraw.part).check()
  await page.getByLabel(texts.withdraw.amount).fill('30')
  // The keyboard leaves almost nothing of a phone on its side.
  await page.setViewportSize({ width: 568, height: 110 })
  await page.waitForTimeout(100)
  await app.inView(page.getByLabel(texts.withdraw.amount), 'the field on a phone on its side')
  await page.setViewportSize({ width: 568, height: 320 })
  await tap(texts.withdraw.nextWith('30'))
  await refused()
  await page.getByLabel(texts.withdraw.small('75', '100')).check()
  await app.review('30')
  await tap(texts.withdraw.submit('30'))
  await screen(texts.done.title)
  await tap(texts.done.close)
  await app.balance('45')
  await tap(texts.home.withdraw)
  await page.getByLabel(texts.withdraw.small('45', '100')).check()
  await page.getByLabel(texts.withdraw.all('45'), { exact: true }).waitFor()
  await app.review('45')
  await tap(texts.withdraw.submit('45'))
  await screen(texts.done.title)
  await page.getByText(texts.usdc('45')).waitFor()
  await context.close()
}

/** Two payments on the narrowest phone, and the connection drops during the second: one part went out, one didn't. */
async function partSent() {
  const app = await open(undefined, undefined, { viewport: { width: 320, height: 568 } })
  const { page, screen, tap, context } = app
  await receive(app)
  await (
    await app.paid()
  )()
  await app.balance('150')
  await tap(texts.home.withdraw)
  await app.review('150')
  await page.getByText(texts.withdraw.transfers(2).split('. ')[0]).waitFor()
  const destination = await reviewed(page)
  await cutAfterProof(app, 1, async () => {
    await page.getByText(texts.wait.part(2, 2)).waitFor()
    await screen(texts.wait.send)
  })
  await tap(texts.withdraw.submit('150'))
  await screen(texts.stopped.title)
  await page.getByText(texts.stopped.partSent('75', '150')).waitFor()
  await page.getByText(texts.stopped.unchecked).waitFor()
  await page.getByText(texts.stopped.restKept).waitFor()
  assert.equal(await page.getByText(texts.stopped.nothingSent.split('. ')[0]).count(), 0)
  await tap(texts.back)
  await page.getByText(texts.home.outdated.split('. ')[0]).waitFor()
  // Part of the money left, so the balance from before isn't shown at all.
  assert.equal(await page.getByRole('button', { name: texts.home.showLabel }).count(), 0)
  assert.equal(await page.getByRole('button', { name: texts.home.withdraw }).count(), 0)
  // The app also looks by itself every few seconds. With a connection, that could come before the
  // tap and take the button away.
  await tap(texts.home.check)
  await page.getByText(texts.home.outdated.split('. ')[0]).waitFor()
  await context.setOffline(false)
  await app.balance('75')
  // What was sent went to this address, and the warning has to fit on this phone too.
  await tap(texts.home.withdraw)
  await app.choose('75')
  await tap(texts.withdraw.next)
  await app.alert(texts.problems.address.split('. ')[0])
  await page.getByRole('textbox').fill(destination)
  await tap(texts.withdraw.next)
  await page.getByText(texts.withdraw.used.split('. ')[0]).waitFor()
  await app.seen(texts.withdraw.used.split('. ')[0])
  await context.close()
}

/** The connection drops right after the money goes out, so nobody knows whether it did. */
async function lostAnswer() {
  const app = await open(undefined, portOf(smallServer))
  const { page, screen, tap, context } = app
  await receive(app)
  // First the relay has no more for today. Then the call reaches the vault, and neither its answer
  // nor anything else comes back.
  let full = true
  await page.route('**/test/relay/', async (route) => {
    if (full) return route.fulfill({ json: { error: 'daily_limit' } })
    await route.fetch(direct(route))
    await context.setOffline(true)
    await route.abort()
  })
  await tap(texts.home.withdraw)
  await page.getByLabel(texts.withdraw.small('75', '100')).check()
  await app.review('75')
  await tap(texts.withdraw.submit('75'))
  await screen(texts.stopped.unknownTitle)
  for (const part of texts.stopped.limited.split('. ')) await app.alert(part)
  assert.equal(await page.getByText(texts.problems.unknown.split('. ')[0]).count(), 0)
  full = false
  await tap(texts.stopped.check)
  await app.alert(texts.problems.unknown.split('. ')[0])
  await screen(texts.stopped.unknownTitle)
  // There is no way back from here, so it says how long it can take and what closing the page costs.
  for (const part of texts.stopped.keepOpen.split('. ')) await page.getByText(part).waitFor()
  for (const name of [texts.back, texts.dock.exit, texts.dock.back]) {
    assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name)
  }
  await context.setOffline(false)
  await tap(texts.stopped.check)
  await screen(texts.done.title)
  await page.getByText(texts.usdc('0'), { exact: true }).waitFor()
  await context.close()
}

/** A payment that nobody approved, taken back in the open. The files for it come only then. */
async function inPublic() {
  const app = await open(undefined, undefined, { viewport: { width: 320, height: 568 } })
  const { page, screen, tap, messages, context } = app
  const files = []
  page.on('request', (r) => r.url().includes('/ragequit.') && files.push(r.url()))
  await screen(texts.start.title)
  await app.create()
  await screen(texts.home.title)
  await page.getByText(texts.home.empty).waitFor()
  assert.equal(await page.getByRole('button', { name: texts.return.open }).count(), 0)
  await app.paid()
  await tap(texts.return.open)
  await screen(texts.return.title('75'))
  // Before anything can be confirmed, it says who will see it and that the money stays there.
  const card = page.locator('.public')
  await card.getByText(texts.privacy.open.from).waitFor()
  await card.getByText(texts.privacy.open.nothingHidden).waitFor()
  assert.equal(await card.getByText(texts.privacy.public, { exact: true }).count(), 4)
  assert.equal(await card.getByText(texts.privacy.hidden).count(), 0)
  await page.getByText(texts.return.stays.split('. ')[1]).waitFor()
  const order = await page.evaluate(() =>
    ['.public', '.caution', '.caution + p', '.actions'].map(
      (x) => globalThis.document.querySelector(x).getBoundingClientRect().top
    )
  )
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
    'the button comes last'
  )
  assert.deepEqual(files, [])
  await tap(texts.return.open)
  await screen(texts.return.stoppedTitle)
  await app.alert(texts.problems['no gas'])
  await page.getByText(texts.stopped.nothingSent.split('. ')[0]).waitFor()
  // The whole address to send the ETH to is right there, also on the narrowest phone.
  await page.getByText(texts.return.yours, { exact: true }).waitFor()
  await app.inView(page.locator('.fund'), 'the address that needs ETH')
  assert.equal(await page.getByRole('button', { name: texts.return.open }).count(), 0)
  await tap(texts.back)
  await screen(texts.home.title)
  await app.funded()
  await tap(texts.return.open)
  await screen(texts.return.title('75'))
  await page.getByText(texts.return.needs).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: texts.return.open }).dblclick()
  await screen(texts.return.doneTitle)
  await page.getByText(texts.return.done).waitFor()
  await page.getByText(texts.usdc('0'), { exact: true }).waitFor()
  assert.equal(new Set(files).size, files.length, 'the files are downloaded once')
  assert.equal(files.length, 2)
  // With several payments, choosing one comes before what it gives up.
  await tap(texts.done.close)
  await app.paid()
  await app.paid(20_000_000n)
  await app.balance('95')
  await tap(texts.return.open)
  await screen(texts.return.choose)
  assert.equal(await page.getByRole('radio').count(), 2)
  const twenty = page.locator('.option', { hasText: texts.usdc('20') }).getByRole('radio')
  await twenty.check()
  // The button that sends it comes up in the same place, and the second tap must miss it.
  await page.getByRole('button', { name: texts.withdraw.nextWith('20') }).dblclick()
  await page.waitForTimeout(300)
  await screen(texts.return.title('20'))
  await tap(texts.dock.back)
  await screen(texts.return.choose)
  assert.equal(await twenty.isChecked(), true)
  await tap(texts.dock.back)
  await screen(texts.home.title)
  // With very large text the button comes after the warnings, so nobody confirms without them.
  await page.evaluate(() => (globalThis.document.documentElement.style.fontSize = '32px'))
  await tap(texts.return.open)
  await twenty.check()
  await tap(texts.withdraw.nextWith('20'))
  await screen(texts.return.title('20'))
  const [warnings, button] = await page.evaluate(() =>
    ['.caution', '.actions'].map((x) => {
      const { top, bottom } = globalThis.document.querySelector(x).getBoundingClientRect()
      return { top, bottom }
    })
  )
  assert.ok(button.top >= warnings.bottom, 'the button covers the warnings')
  await page.evaluate(() => (globalThis.document.documentElement.style.fontSize = ''))
  // The one that was chosen goes out, and not the first of the list.
  await tap(texts.return.open)
  await screen(texts.return.doneTitle)
  await page.locator('.amount', { hasText: texts.usdc('20') }).waitFor()
  await page.locator('.row', { hasText: texts.withdraw.left + texts.usdc('75') }).waitFor()
  await storesOnly(page, [...WITHDRAWAL, ...RETURN])
  assert.deepEqual(messages, [])
  await context.close()
}

/** The service turns the private withdrawal down. What was left of an earlier one goes out in public, and the answer is lost. */
async function leftover() {
  const app = await open()
  const { page, screen, tap, context } = app
  await receive(app)
  await tap(texts.home.withdraw)
  await page.getByLabel(texts.withdraw.part).check()
  await page.getByLabel(texts.withdraw.amount).fill('30')
  await app.review('30')
  await tap(texts.withdraw.submit('30'))
  await screen(texts.done.title)
  await tap(texts.done.close)
  await app.balance('45')
  await app.funded()
  await page.route('**/test/relay/', (route) =>
    route.fulfill({ json: { error: 'call_not_allowed' } })
  )
  await app.withdrawAll('45')
  await screen(texts.stopped.title)
  await tap(texts.return.open)
  await screen(texts.return.title('45'))
  // It also shows whose the earlier withdrawal was, so the warning is another one.
  for (const part of texts.privacy.open.fromChange.split('. ')) {
    await page.locator('.public').getByText(part).waitFor()
  }
  let held
  await page.route('**/test/rpc', (route) => {
    const body = route.request().postData()
    if (!body?.includes('eth_sendRawTransaction')) return route.continue()
    held = body
    return route.abort()
  })
  await tap(texts.return.open)
  await screen(texts.stopped.unknownTitle)
  await app.alert(texts.return.unknown)
  for (const part of texts.return.again.split('. ')) await page.getByText(part).waitFor()
  assert.equal(await page.getByText(texts.stopped.nothingSent.split('. ')[0]).count(), 0)
  assert.equal(await page.getByText(texts.stopped.keepOpen.split('. ')[0]).count(), 0)
  await tap(texts.back)
  await page.getByText(texts.home.returning).waitFor()
  assert.equal(
    await page.getByRole('button', { name: texts.home.withdraw, exact: true }).count(),
    0
  )
  await page.unroute('**/test/rpc')
  // It was only late. Home doesn't just show the money as gone, because closing the page loses it.
  await page.evaluate((body) => globalThis.fetch('/test/rpc', { method: 'POST', body }), held)
  await screen(texts.return.doneTitle)
  await page.getByText(texts.return.done).waitFor()
  await tap(texts.done.close)
  await page.getByText(texts.home.empty).waitFor()
  await context.close()
}

/** The language of the device, the switch, a computer, and leaving from the screen. */
async function inEnglish() {
  const wide = { locale: 'en-US', viewport: { width: 1280, height: 760 } }
  const app = await open(undefined, undefined, wide)
  const { page, screen, tap, context, t } = app
  await screen(t.start.title)
  await tap(t.dock.otherLanguage)
  await page.getByRole('heading', { name: texts.start.title, exact: true }).waitFor()
  await tap(texts.dock.otherLanguage)
  await page.locator('html[lang=en]').waitFor()
  await receive(app)
  await tap(t.home.withdraw)
  await page.getByLabel(t.withdraw.part).check()
  await page.getByLabel(t.withdraw.amount).fill('30.50')
  await app.review('30.50')
  // The language changes in the middle of the form, and nothing is lost.
  await tap(t.dock.otherLanguage)
  await screen(texts.withdraw.review, texts)
  await page.getByRole('button', { name: texts.withdraw.submit('30,50') }).waitFor()
  assert.equal(await page.locator(':focus').textContent(), texts.dock.otherLanguage)
  await tap(texts.dock.otherLanguage)
  await screen(t.withdraw.review)
  await tap(t.dock.help)
  await page.getByText(t.help.questions[1].question).click()
  await page.getByText(t.help.questions[1].answer.split('. ')[0]).waitFor()
  const site = page.getByRole('link', { name: t.help.site })
  assert.equal(await site.getAttribute('target'), '_blank', 'the wallet stays open')
  await tap(t.help.close)
  await tap(t.withdraw.submit('30.50'))
  await screen(t.done.title)
  await page.getByText(t.usdc('44.50')).waitFor()
  await tap(t.done.close)
  await tap(t.dock.exit)
  await tap(t.exit.stay)
  const focused = page.locator(':focus')
  assert.equal(await focused.textContent(), t.dock.exit, 'the focus comes back')
  await screen(t.home.title)
  await tap(t.dock.exit)
  await tap(t.exit.leave)
  await screen(t.start.title)
  await context.close()
}

/** A device in a language the app doesn't speak gets English, also while the app loads. */
async function otherLanguage() {
  const script = '**/assets/index-*.js'
  const cut = (page) => page.route(script, (route) => route.abort())
  const { page, screen, context } = await open(cut, undefined, { locale: 'fr-FR' })
  await page.getByText(english.loading).waitFor()
  assert.equal(await page.getByText(texts.loading).isVisible(), false)
  await page.unroute(script)
  await page.reload()
  await screen(english.start.title)
  await context.close()
}

/** With letters twice as big, a phrase that doesn't fit wraps, also in an answer that opens later. */
async function largeText() {
  const app = await open(
    (page) =>
      page.addInitScript(() =>
        globalThis.addEventListener('DOMContentLoaded', () => {
          globalThis.document.documentElement.style.fontSize = '32px'
        })
      ),
    undefined,
    { viewport: { width: 320, height: 568 } }
  )
  const { page, tap, context } = app
  await tap(texts.dock.help)
  for (const { question, answer } of Object.values(texts.help.questions)) {
    await page.getByText(question).click()
    await page.getByText(answer.split('. ')[0]).waitFor()
    await page.waitForTimeout(100)
    const cut = await page
      .getByRole('dialog')
      .evaluate((dialog) =>
        [dialog, ...dialog.querySelectorAll('h2, p, summary, a')]
          .filter((e) => e.checkVisibility() && e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.textContent)
      )
    assert.deepEqual(cut, [], 'the help is cut')
  }
  await context.close()
}

const readAloud = () => screenReader({ open, texts })
const gettingPaid = () =>
  receiveAndActivity({ open, texts, receive, storesOnly, files: WITHDRAWAL, explorer: EXPLORER })

/** The first one mostly waits, so it starts first. */
const scenarios = [
  stalledDownload,
  journey,
  comingBack,
  nextVisit,
  newWords,
  noStorage,
  wrongFile,
  failedDownload,
  ordinaryPage,
  start,
  partSent,
  smallPayments,
  inEnglish,
  inPublic,
  leftover,
  lostAnswer,
  otherLanguage,
  largeText,
  readAloud,
  gettingPaid,
]
/** Each one makes proofs, so a computer with few cores can't run them all at once. */
const together = Math.max(3, availableParallelism() - 3)
async function runNext() {
  for (let next = scenarios.shift(); next; next = scenarios.shift()) {
    const start = performance.now()
    await next()
    console.log(`${next.name}: ${Math.round((performance.now() - start) / 1000)} s`)
  }
}

/** What each open page shows, to know how far a scenario got before it failed. */
async function showPages() {
  for (const page of browser.contexts().flatMap((context) => context.pages())) {
    const text = await page.locator('body').innerText({ timeout: 5000 }).catch(String)
    console.error('---', text.replace(/\s+/g, ' ').slice(0, 300))
  }
}

try {
  await Promise.all(Array.from({ length: together }, runNext))
  console.log('browser test passed')
} catch (err) {
  await showPages()
  throw err
} finally {
  await browser.close()
  await server.close()
  await smallServer.close()
  for (const folder of [dist, small]) rmSync(folder, { recursive: true, force: true })
}
process.exit(0) // the build keeps threads open

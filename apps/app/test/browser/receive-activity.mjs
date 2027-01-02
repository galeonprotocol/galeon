// SPDX-License-Identifier: GPL-3.0-or-later
// Gets paid and looks at the past through the real screens: the code, its drawing, sharing, the
// money outside the vault, the list, the receipts, and what the page asks and keeps meanwhile.
import assert from 'node:assert/strict'
import { decodeCode, encodeCode } from '@galeon/wallet-core'
import decodeQR from 'qr/decode.js'

/** A share sheet and a clipboard that write down what they get. */
const devices = (page) =>
  page.addInitScript(() => {
    const { navigator } = globalThis
    globalThis.shared = []
    globalThis.copied = []
    const define = (name, value) =>
      Object.defineProperty(navigator, name, { value, writable: true })
    define('canShare', () => true)
    define('share', async ({ text, ...rest }) => {
      if (Object.keys(rest).length) throw new Error('more than a text')
      if (globalThis.sheet) throw globalThis.sheet()
      globalThis.shared.push(text)
    })
    const writeText = async (text) => {
      if (globalThis.noClipboard) throw new Error('blocked')
      globalThis.copied.push(text)
    }
    define('clipboard', { writeText })
  })

/** What a camera would read from the drawing on the screen. */
async function scanned(page) {
  const picture = await page.locator('.qr').screenshot()
  const image = await page.evaluate(
    async (bytes) => {
      const { createImageBitmap, OffscreenCanvas, Blob } = globalThis
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
      const { width, height } = bitmap
      const context = new OffscreenCanvas(width, height).getContext('2d')
      context.drawImage(bitmap, 0, 0)
      return { width, height, data: [...context.getImageData(0, 0, width, height).data] }
    },
    [...picture]
  )
  return decodeQR({ ...image, data: new Uint8Array(image.data) })
}

async function theCode(app, t) {
  const { page, screen, tap } = app
  await tap(t.receive.open)
  await screen(t.receive.title)
  const code = await page.locator('.groups').textContent()
  const owner = decodeCode(code, 31337n)
  assert.equal(code, encodeCode(owner, 31337n), 'the code shows whole and without gaps')
  const address = owner.toString(16).padStart(40, '0')
  assert.equal(await page.getByText(address).count(), 0, 'no address is offered')
  assert.equal(await scanned(page), code, 'the drawing says the same')
  await page.getByRole('img', { name: t.receive.qr }).waitFor()
  for (const line of [t.receive.hint, t.receive.only, t.receive.seen])
    for (const part of line.split('. ')) await page.getByText(part).waitFor()

  await tap(t.receive.copy)
  await page.getByRole('status').getByText(t.receive.copied).waitFor()
  await page.evaluate(() => (globalThis.noClipboard = true))
  await tap(t.receive.copy)
  await page.getByText(t.receive.notCopied.split('. ')[0]).waitFor()
  await page.evaluate(() => (globalThis.noClipboard = false))
  // Selecting it by hand takes all of it, also without gaps.
  await page.locator('.groups').click()
  assert.equal(await page.evaluate(() => String(globalThis.getSelection())), code)
  await tap(t.receive.share)
  // Closing the sheet is no problem, and one that fails says what to do.
  const fail = (name) =>
    page.evaluate((x) => {
      globalThis.sheet = () => new globalThis.DOMException('x', x)
    }, name)
  await fail('AbortError')
  await tap(t.receive.share)
  assert.equal(await page.getByText(t.receive.notShared.split('. ')[0]).count(), 0)
  await fail('NotAllowedError')
  await tap(t.receive.share)
  await page.getByText(t.receive.notShared.split('. ')[0]).waitFor()
  await page.evaluate(() => (globalThis.sheet = undefined))
  const got = await page.evaluate(() => [globalThis.shared.splice(0), globalThis.copied.splice(0)])
  assert.deepEqual(got, [[code], [code]], 'the code alone goes out, once for each tap')
  await tap(t.dock.back)
  await screen(t.home.title)
  return address
}

/** Opens one line of the list, checks its receipt and returns what Share sends. */
async function receipt({ page, screen, tap, context }, t, explorer, { at, kind, amount, state }) {
  await page.locator('.entry').nth(at).click()
  await screen(t.activity.kinds[kind])
  await page.locator('.amount', { hasText: amount }).waitFor()
  await page.locator('.row', { hasText: t.activity.state }).getByText(state).waitFor()
  const time = await page
    .locator('.row', { hasText: t.activity.time })
    .locator('strong')
    .textContent()
  const link = page.getByRole('link', { name: `${t.activity.explorer}, ${t.activity.newTab}` })
  const address = await link.getAttribute('href')
  assert.match(address, new RegExp(`^${explorer}/tx/0x[0-9a-f]{64}$`))
  assert.equal(await link.getAttribute('target'), '_blank')
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
  await page.getByText(t.activity.explorerKnows).waitFor()
  assert.equal(
    await page.getByText(t.activity.unnamed.split('. ')[0]).count(),
    kind === 'sent' ? 1 : 0
  )
  await tap(t.activity.share)
  const text = (await page.evaluate(() => globalThis.shared.splice(0))).join()
  for (const part of [t.activity.kinds[kind], t.usdc(amount), state, time, t.testNetwork])
    assert.ok(text.includes(part), `${part} is missing in ${text}`)
  assert.ok(text.includes(address.split('/tx/')[1]))
  assert.ok(!text.includes('http'), 'no link, because apps open them for a preview')
  // It opens in its own tab, which can't reach this one and doesn't learn where it came from.
  const [tab] = await Promise.all([context.waitForEvent('page'), link.click()])
  assert.equal(await tab.evaluate(() => globalThis.opener), null)
  await tab.close()
  await tap(t.dock.back)
  await screen(t.activity.title)
  return text
}

export async function receiveAndActivity({ open, texts: t, receive, storesOnly, files, explorer }) {
  const asked = []
  const app = await open(devices, undefined, { viewport: { width: 360, height: 800 } })
  const { page, screen, tap, context, host } = app
  page.on('request', (r) => asked.push([r.url(), r.postData() ?? '']))
  const lines = () => page.locator('.entry')
  await receive(app)
  // Until here the vault had to register this person by name.
  asked.length = 0
  const address = await theCode(app, t)

  await tap(t.home.withdraw)
  await page.getByLabel(t.withdraw.part).check()
  await page.getByLabel(t.withdraw.amount).fill('30,50')
  await app.review('30,50')
  const destination = await page
    .getByRole('main')
    .getByText(/^0x[0-9a-f]{40}$/)
    .textContent()
  await tap(t.withdraw.submit('30,50'))
  await screen(t.done.title)
  await tap(t.done.close)
  await app.balance('44,50')
  const approveLater = await app.paid(20_000_000n)
  await page.getByText(t.home.partReady).waitFor()

  await tap(t.activity.open)
  await screen(t.activity.title)
  assert.equal(await lines().count(), 3)
  const shown = async (at) => (await lines().nth(at).textContent()).replaceAll('\u00a0', ' ')
  assert.match(
    await shown(0),
    new RegExp(`${t.activity.kinds.received} \\+20 USDC ${t.activity.states.waiting} · .*202\\d`)
  )
  assert.match(await shown(1), new RegExp(`${t.activity.kinds.sent} −30,50 USDC .*202\\d`))
  assert.match(await shown(2), new RegExp(`${t.activity.kinds.received} \\+75 USDC .*202\\d`))
  const at = (n, kind, amount, state) => ({ at: n, kind, amount, state })
  const look = (one) => receipt(app, t, explorer, one)
  await look(at(0, 'received', '20', t.activity.states.waiting))
  const sent = await look(at(1, 'sent', '30,50', t.activity.done))
  assert.ok(!sent.includes(destination), 'the destination is not in the history')
  await look(at(2, 'received', '75', t.activity.states.ready))
  // It is approved while the receipt is open.
  await lines().first().click()
  await approveLater()
  await page.getByText(t.activity.states.ready).waitFor()
  await tap(t.dock.back)
  await tap(t.dock.back)
  await screen(t.home.title)

  // Without a connection the list stays, and says that it may be old.
  await tap(t.activity.open)
  await context.setOffline(true)
  await page.getByText(t.activity.outdated.split('. ')[0]).waitFor()
  assert.equal(await lines().count(), 3)
  await context.setOffline(false)
  await page.getByText(t.activity.outdated.split('. ')[0]).waitFor({ state: 'detached' })
  await tap(t.dock.back)

  // The node never heard of this person again, unless together with everyone.
  const named = asked.filter(([url, body]) => (url + body).includes(address))
  assert.deepEqual(
    named.filter(([, body]) => !body.includes('ca11bde0')),
    []
  )
  // The prover's workers start from a blob, which has no host.
  const places = new Set(asked.flatMap(([url]) => new URL(url).host || []))
  assert.deepEqual([...places], [host], 'nobody else is asked for anything')
  await storesOnly(page, files)
  assert.deepEqual(app.messages, [])
  await context.close()
  await moneyOutside(open, t)
}

/** An ordinary wallet sent money to the address. */
async function moneyOutside(open, t) {
  // The app looks once a minute, so its first question waits until the money is there.
  const { promise: there, resolve: arrived } = Promise.withResolvers()
  // Every read of the vault asks for this block, and nothing else does.
  const { promise: readable, resolve: read } = Promise.withResolvers()
  const late = (page) =>
    page.route('**/test/rpc', async (route) => {
      const body = route.request().postData() ?? ''
      if (body.includes('ca11bde0')) await there
      if (body.includes('"finalized"')) await readable
      return route.continue()
    })
  const app = await open(late, undefined, { viewport: { width: 320, height: 568 } })
  const { page, screen, tap, context } = app
  await screen(t.start.title)
  await tap(t.start.create)
  await screen(t.home.title)
  // Before the vault was read, nobody knows that nothing came in.
  await tap(t.activity.open)
  await screen(t.activity.title)
  await page.getByText(t.activity.updating).waitFor()
  assert.equal(await page.getByText(t.activity.empty).count(), 0)
  read()
  await page.getByText(t.activity.empty).waitFor()
  await tap(t.dock.back)
  await app.straight(7_000_000n)
  arrived()
  await page.getByText(t.receive.outsideOf('7')).waitFor()
  for (const part of t.receive.outsideWhy.split('. ')) await page.getByText(part).waitFor()
  await page.getByText(t.receive.outsideNext).waitFor()
  await screen(t.home.title)
  // The amount is covered with the balance.
  await (
    await app.paid()
  )()
  await page.getByText(t.receive.outside).waitFor()
  assert.equal(await page.getByText(t.receive.outsideOf('7')).count(), 0)
  await app.balance('75')
  await page.getByText(t.receive.outsideOf('7')).waitFor()
  // Without a share sheet there is nothing to share with.
  await tap(t.receive.open)
  await screen(t.receive.title)
  const shares = await page.evaluate(() => 'share' in globalThis.navigator)
  assert.equal(await page.getByRole('button', { name: t.receive.share }).count(), shares ? 1 : 0)
  await context.close()
}

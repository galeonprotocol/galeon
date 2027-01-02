// SPDX-License-Identifier: GPL-3.0-or-later
// Goes through the app and checks what a screen reader gets: whole sentences, texts that are said
// when they appear, and a focus that never gets lost.
import assert from 'node:assert/strict'

/** Everything that appears in a live region, as a screen reader would say it. */
const listen = (page) =>
  page.addInitScript(() => {
    const { document, MutationObserver } = globalThis
    globalThis.said = []
    new MutationObserver((changes) => {
      const lives = changes.map(({ target }) => {
        const element = target.nodeType === 1 ? target : target.parentElement
        return element?.closest('[role=alert], [role=status]')
      })
      for (const live of new Set(lives))
        if (live?.textContent) globalThis.said.push(live.textContent)
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })

export async function screenReader({ open, texts }) {
  const app = await open(listen)
  const { page, screen, tap, context } = app
  const t = texts.withdraw
  const plain = (text) => text.replaceAll('\u00a0', ' ')
  /** What was said since the last time. */
  const said = async () => (await page.evaluate(() => globalThis.said.splice(0))).map(plain)
  const says = async (text) => {
    const all = await said()
    assert.ok(
      all.some((one) => one.includes(text)),
      `"${text}" isn't said, only ${JSON.stringify(all)}`
    )
  }
  const focused = async () => plain(await page.locator(':focus').textContent())
  /** An inline-block makes a screen reader stop in the middle of a sentence. */
  const whole = async () => {
    const shapes = await page
      .locator('.phrase')
      .evaluateAll((all) => all.map((e) => globalThis.getComputedStyle(e).display))
    assert.deepEqual([...new Set(shapes)], ['inline'])
    assert.ok(await page.locator('.phrase.whole').count(), 'no phrase is kept on one line')
  }

  await screen(texts.start.title)
  const title = page.getByRole('heading', { name: texts.start.title, exact: true })
  assert.equal(await title.getAttribute('aria-describedby'), 'notice')
  assert.equal(plain(await page.locator('#notice').textContent()), texts.testNetwork)
  assert.equal(await page.locator('[lang=en]').textContent(), texts.dock.otherLanguage)
  await whole()

  await tap(texts.start.create)
  await screen(texts.words.title)
  await whole()
  const words = await page.locator('.words strong').allTextContents()
  await tap(texts.words.copied)
  await app.answer(words.map(() => 'zzz'))
  for (const time of ['first', 'second']) {
    await said()
    await tap(texts.words.confirm)
    await page.waitForTimeout(50)
    await says(texts.words.wrong('', true).split('. ')[1])
    const field = page.getByRole('textbox').first()
    assert.equal(await field.getAttribute('aria-describedby'), 'problem', time)
  }
  await app.answer(words)
  await tap(texts.words.confirm)
  await page.getByText(texts.home.empty).waitFor()
  const approve = await app.paid()
  await approve()
  await page.getByText(texts.home.ready).waitFor()
  await said()
  await tap(texts.home.showLabel)
  await page.getByText(texts.usdc('75'), { exact: true }).waitFor()
  await says(texts.usdc('75'))
  await tap(texts.dock.help)
  await page.getByRole('link', { name: texts.help.newTab }).waitFor()
  await whole()
  await tap(texts.help.close)

  await tap(texts.home.withdraw)
  await screen(t.title)
  await page.getByRole('radio', { name: t.partHint }).check()
  const amount = page.getByRole('textbox', { name: t.amount })
  assert.equal(await amount.getAttribute('aria-invalid'), 'false')
  for (const time of ['first', 'second']) {
    await tap(t.next)
    await page.waitForTimeout(50)
    await says(texts.problems.amount)
    assert.equal(await amount.getAttribute('aria-invalid'), 'true', time)
  }
  assert.equal(await amount.getAttribute('aria-describedby'), 'problem')
  assert.equal(plain(await page.locator('#problem').textContent()), texts.problems.amount)

  /** Sends 30 to the address in the field. */
  const send = async () => {
    await screen(t.review)
    // What shows is in words, so nothing depends on the icons.
    const card = page.getByRole('region', { name: texts.privacy.title })
    assert.equal(await card.getByText(texts.privacy.public, { exact: true }).count(), 3)
    assert.equal(await card.getByText(texts.privacy.deducible, { exact: true }).count(), 1)
    await whole()
    await tap(t.submit('30'))
    await screen(texts.done.title)
    await tap(texts.done.close)
  }
  await amount.fill('30')
  await tap(t.nextWith('30'))
  await screen(t.destination('30'))
  const address = page.getByRole('textbox', { name: t.destinationName })
  const destination = '0x' + 'a1'.repeat(20)
  await address.fill(destination)
  await tap(t.next)
  await send()

  // The same address again. The button turns into the safe choice and keeps the focus.
  await tap(texts.home.withdraw)
  await said()
  await page.getByRole('button', { name: t.nextWith('45') }).dblclick()
  await page.getByRole('button', { name: texts.privacy.change }).waitFor()
  await says(texts.privacy.everything)
  assert.equal(await focused(), texts.privacy.change)
  assert.equal(await page.getByRole('radio').first().isChecked(), true, 'a second tap does nothing')
  await tap(texts.privacy.keep)
  await screen(t.destination('45'))
  await address.fill(destination)
  await said()
  await page.getByRole('button', { name: t.next, exact: true }).dblclick()
  await page.getByRole('button', { name: t.change }).waitFor()
  await says(t.used)
  assert.equal(await focused(), t.change)
  assert.equal(await address.inputValue(), destination, 'a second tap erases nothing')
  await page.waitForTimeout(600)
  // One press of Enter works, and holding it does no more than that.
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  assert.equal(await address.inputValue(), '')
  await address.fill(destination)
  await page.getByRole('button', { name: t.next, exact: true }).focus()
  await page.keyboard.down('Enter')
  await page.getByRole('button', { name: t.change }).waitFor()
  await page.waitForTimeout(600)
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  assert.equal(await address.inputValue(), destination, 'holding Enter erases nothing')
  await tap(t.change)
  assert.equal(await address.inputValue(), '')
  await context.close()
}

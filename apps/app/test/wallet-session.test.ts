// SPDX-License-Identifier: GPL-3.0-or-later
import { phraseLanguage } from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { VAULT, PAYER, SHOP, USDC, prover, refusal, world } from './setup.js'

describe('newPhrase', () => {
  it('makes twelve Spanish words, different each time', () => {
    const phrase = newPhrase()
    expect(phrase.split(' ')).toHaveLength(12)
    expect(phraseLanguage(phrase)).toBe('spanish')
    expect(newPhrase()).not.toBe(phrase)
  })
})

describe('receiving', () => {
  it('starts empty, shows a payment, and frees it once approved', async () => {
    const { organisation, approvals, wallet } = await world()
    const ana = await wallet()
    expect(await ana.view()).toEqual({
      ...{ balance: 0n, available: 0n, small: 0n, payments: [], setAside: 0, notes: [] },
      ...{ returned: [], activity: [] },
    })

    const tx = await organisation.pay(ana.owner, 75n * USDC)
    const waiting = await ana.view()
    expect(waiting).toMatchObject({ balance: 75n * USDC, available: 0n })
    expect(waiting.payments).toEqual([{ height: 2, value: 75n * USDC, approved: false }])
    expect(await refusal(ana.plan(USDC))).toBe('waiting for approval')

    expect(await approvals.review(tx)).toBe(true)
    const ready = await ana.view()
    const note = {
      nullifier: expect.any(BigInt),
      approved: true,
      small: false,
      change: false,
      returning: false,
    }
    // Only what choosing needs. The note's secret stays in the wallet.
    const notes = [{ ...note, note: { value: 75n * USDC } }]
    expect(ready).toMatchObject({ available: 75n * USDC })
    expect(ready.notes).toEqual(notes)
  })

  it('counts small payments and what is left of them apart, but not the rest of others', async () => {
    const { vault, wallet, pay } = await world()
    const ana = await wallet()
    // The limit itself isn't small.
    for (const value of [2n * USDC, USDC, USDC - 1n]) await pay(ana.owner, value)
    expect(await ana.view()).toMatchObject({ available: 4n * USDC - 1n, small: USDC - 1n })
    const take = async (value: bigint, amount: bigint, withSmall = false) => {
      const parts = await ana.plan(amount, withSmall)
      expect(parts).toHaveLength(1)
      await ana.send(await ana.prove(parts[0], SHOP))
      expect(vault.paidTo(SHOP)).toBe(value)
    }
    await take(USDC / 2n, USDC / 2n, true) // from the small one, the smallest that covers it
    await take(2n * USDC, (3n * USDC) / 2n) // from the 2 USDC
    const half = USDC / 2n
    expect(await ana.view()).toMatchObject({ available: 2n * USDC - 1n, small: half - 1n })
    const other = await WalletSession.create(vault, prover, newPhrase(), { smallPayment: 0n })
    await pay(other.owner, 1n)
    expect(await other.view()).toMatchObject({ available: 1n, small: 0n })
  })

  it('shows nothing to anyone else', async () => {
    const { wallet, pay } = await world()
    const ana = await wallet()
    const luis = await wallet()
    await pay(ana.owner, 75n * USDC)
    expect((await luis.view()).payments).toEqual([])
  })

  it('needs the person to be registered', async () => {
    const { organisation } = await world()
    expect(await refusal(organisation.pay(5n, USDC))).toBe('unregistered')
  })
})

describe('a history that does not add up', () => {
  it('is not shown as a balance, and nothing is planned or proved with it', async () => {
    const { vault, wallet, pay } = await world()
    const ana = await wallet()
    await pay(ana.owner, 75n * USDC)
    const [part] = await ana.plan('all')
    const { log, ...rest } = await vault.history()
    // Everything is there but the approval, or the summary is for other notes.
    const short = { ...rest, log: log.slice(0, -1) }
    const other = { log, ...rest, state: { ...rest.state, state: { size: 1, root: 1n } } }
    for (const bent of [short, other]) {
      const spy = vi.spyOn(vault, 'history').mockResolvedValue(bent)
      for (const run of [() => ana.view(), () => ana.plan('all'), () => ana.prove(part, SHOP)]) {
        expect(await refusal(run())).toBe('final state')
      }
      spy.mockRestore()
    }
  })
})

describe('proving', () => {
  it('spends the note it was asked to, or none', async () => {
    const { vault, wallet, pay } = await world()
    const ana = await wallet()
    for (const value of [90n, 40n]) await pay(ana.owner, value * USDC)
    const [part] = await ana.plan(30n * USDC)
    await ana.send(await ana.prove(part, SHOP))
    expect(await ana.view()).toMatchObject({ balance: 100n * USDC })
    // The other note could pay for this, but then the person would pay twice.
    expect(await refusal(ana.prove(part, SHOP))).toBe('spent')
    expect(vault.paidTo(SHOP)).toBe(30n * USDC)
  })

  it('refuses destinations that make no sense', async () => {
    const { wallet, pay } = await world()
    const ana = await wallet()
    await pay(ana.owner, USDC)
    const [part] = await ana.plan('all')
    for (const to of [0n, 1n << 160n, VAULT.vault]) {
      expect(await refusal(ana.prove(part, to))).toBe('destination')
    }
  })
})

describe('secrets', () => {
  it('leaves nothing in storage, logs or the public record', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) =>
      vi.spyOn(console, k)
    )
    const { vault, pay } = await world()
    const phrase = newPhrase()
    const ana = await WalletSession.create(vault, prover, phrase)
    await pay(ana.owner, USDC)
    const [part] = await ana.plan('all')
    await ana.send(await ana.prove(part, SHOP))
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    const text = JSON.stringify([(await vault.history()).log, ana], (_, x) =>
      typeof x === 'bigint' ? x.toString() : x
    )
    expect(text).toContain(String(PAYER))
    for (const word of phrase.split(' ')) expect(text).not.toContain(`"${word}"`)
    expect(text).not.toContain(phrase)
  })
})

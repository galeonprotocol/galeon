// SPDX-License-Identifier: GPL-3.0-or-later
import { phraseLanguage } from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { PAYER, SHOP, USDC, prover, refusal, world } from './setup.js'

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
    expect(await ana.view()).toEqual({ balance: 0n, available: 0n, largest: 0n, payments: [] })

    const height = await organisation.pay(ana.owner, 75n * USDC)
    const waiting = await ana.view()
    expect(waiting).toMatchObject({ balance: 75n * USDC, available: 0n, largest: 0n })
    expect(waiting.payments).toEqual([{ height, value: 75n * USDC, approved: false }])
    expect(await refusal(ana.prepare(USDC, SHOP))).toBe('waiting for approval')

    expect(await approvals.review(height)).toBe(true)
    expect(await ana.view()).toMatchObject({ available: 75n * USDC, largest: 75n * USDC })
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

describe('withdrawing', () => {
  it('takes part of a payment, then the rest', async () => {
    const { vault, wallet, pay } = await world()
    const ana = await wallet()
    await pay(ana.owner, 75n * USDC)

    const part = await ana.prepare(30n * USDC, SHOP)
    expect(part.change).toBe(45n * USDC)
    expect(vault.paidTo(SHOP)).toBe(0n)
    await ana.send(part)
    expect(vault.paidTo(SHOP)).toBe(30n * USDC)
    const view = await ana.view()
    expect(view).toMatchObject({ balance: 45n * USDC, available: 45n * USDC })
    expect(view.payments).toHaveLength(1)

    await ana.send(await ana.prepare(45n * USDC, SHOP + 1n))
    expect(vault.paidTo(SHOP + 1n)).toBe(45n * USDC)
    expect(await ana.view()).toMatchObject({ balance: 0n, available: 0n })
  })

  it('uses the smallest payment that covers the amount', async () => {
    const { wallet, pay } = await world()
    const ana = await wallet()
    for (const value of [90n, 40n, 60n]) await pay(ana.owner, value * USDC)
    expect((await ana.prepare(50n * USDC, SHOP)).change).toBe(10n * USDC)
    expect(await ana.view()).toMatchObject({ balance: 190n * USDC, largest: 90n * USDC })
    expect(await refusal(ana.prepare(100n * USDC, SHOP))).toBe('several withdrawals')
    expect(await refusal(ana.prepare(191n * USDC, SHOP))).toBe('balance')
  })

  it('refuses amounts and destinations that make no sense', async () => {
    const { wallet, pay } = await world()
    const ana = await wallet()
    await pay(ana.owner, USDC)
    expect(await refusal(ana.prepare(0n, SHOP))).toBe('amount')
    for (const to of [0n, 1n << 160n])
      expect(await refusal(ana.prepare(1n, to))).toBe('destination')
  })

  it('never pays twice when the answer is lost', async () => {
    const { vault, wallet, pay } = await world()
    const ana = await wallet()
    await pay(ana.owner, 75n * USDC)
    const prepared = await ana.prepare(75n * USDC, SHOP)
    expect(await ana.find(prepared)).toBeUndefined()
    const receipt = await vault.withdraw(prepared.call)
    expect(await ana.find(prepared)).toEqual(receipt)
    expect(await ana.send(prepared)).toEqual(receipt)
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })

  it('passes on an error when nothing went through', async () => {
    const { vault, wallet, pay } = await world()
    const ana = await wallet()
    await pay(ana.owner, USDC)
    const prepared = await ana.prepare(USDC, SHOP)
    const offline = vi.spyOn(vault, 'withdraw').mockRejectedValueOnce(new Error('offline'))
    await expect(ana.send(prepared)).rejects.toThrow('offline')
    offline.mockRestore()
    await ana.send(prepared)
    expect(vault.paidTo(SHOP)).toBe(USDC)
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
    await ana.send(await ana.prepare(USDC, SHOP))
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    const { height } = await vault.tip()
    const text = JSON.stringify([await vault.read(1, height), ana], (_, x) =>
      typeof x === 'bigint' ? x.toString() : x
    )
    expect(text).toContain(String(PAYER))
    for (const word of phrase.split(' ')) expect(text).not.toContain(`"${word}"`)
    expect(text).not.toContain(phrase)
  })
})

// SPDX-License-Identifier: GPL-3.0-or-later
import type { WalletEvent } from '@galeon/wallet-core'
import { encodeCode } from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { App } from '../src/app/app.js'
import { formatAddress } from '../src/app/format.js'
import {
  type Money,
  clues,
  isAccount,
  othersBehind,
  roundAmount as suggested,
} from '../src/wallet/privacy.js'
import { SHOP, USDC, line, watched, world } from './setup.js'

const deposit = (usdc: bigint) => ({ kind: 'deposit', value: usdc * USDC }) as WalletEvent
const admit = (leaf: bigint) => ({ kind: 'admit', leaf }) as WalletEvent
/** Payments of these amounts, the first `approved` of them approved. */
const paid = (amounts: readonly bigint[], approved = amounts.length) => [
  ...amounts.map(deposit),
  ...amounts.slice(0, approved).map((_, i) => admit(BigInt(i + 1))),
]
/** For an amount that goes out in one transfer. */
const roundAmount = (log: readonly WalletEvent[], money: Money, amount: bigint) =>
  suggested(log, money, [amount], (x) => [x])
const usdc = (...amounts: bigint[]) => amounts.map((x) => x * USDC)

describe('how many other payments could be behind a send', () => {
  const log = paid([10n, 20n, 50n, 50n, 100n])

  it('are those of at least the amount, without the one it is', () => {
    expect(othersBehind(log, usdc(10n))).toBe(4)
    expect(othersBehind(log, usdc(50n))).toBe(2)
    expect(othersBehind(log, [50n * USDC + 1n])).toBe(0)
    expect(othersBehind(log, usdc(100n))).toBe(0)
  })

  it('are never more than the approved ones', () => {
    expect(othersBehind(paid([50n, 50n, 50n, 50n], 2), usdc(50n))).toBe(1)
    expect(othersBehind(paid([50n, 50n, 50n, 50n], 1), usdc(50n))).toBe(0)
    // The same approval twice is one.
    const again = [...[50n, 50n, 50n].map(deposit), admit(1n), admit(1n)]
    expect(othersBehind(again, usdc(50n))).toBe(0)
  })

  it('go by the biggest transfer, which has the fewest', () => {
    expect(othersBehind(log, usdc(10n, 50n, 20n))).toBe(2)
  })

  it('do not count what else is in the history', () => {
    const spend = { kind: 'transact_1x1', amountOut: 50n * USDC } as WalletEvent
    const key = { kind: 'key', owner: 5n } as WalletEvent
    expect(othersBehind([...log, spend, key], usdc(50n))).toBe(2)
  })

  it('are left out when the history lacks the payment itself', () => {
    expect(othersBehind([], usdc(5n))).toBeUndefined()
    expect(othersBehind(log, usdc(101n))).toBeUndefined()
    expect(othersBehind([deposit(50n)], usdc(5n))).toBeUndefined()
    expect(othersBehind(log, [])).toBeUndefined()
  })
})

describe('what ties an amount to a payment', () => {
  const money = (balance: bigint, ...payments: bigint[]) => ({
    ...{ balance: balance * USDC, payments: payments.map((x) => ({ value: x * USDC })) },
  })

  it('is being the same as a payment received, also one that was spent', () => {
    expect(clues(money(95n, 75n, 20n), usdc(20n))).toEqual(['same'])
    expect(clues(money(20n, 75n, 20n), usdc(75n))).toEqual(['same'])
    expect(clues(money(95n, 75n, 20n), usdc(19n))).toEqual([])
    expect(clues(money(95n, 75n, 20n), usdc(75n, 5n))).toEqual(['part'])
  })

  it('is sending everything after one payment, and not after two', () => {
    expect(clues(money(75n, 75n), usdc(75n))).toEqual(['same', 'everything'])
    expect(clues(money(45n, 75n), usdc(45n))).toEqual(['everything'])
    expect(clues(money(45n, 75n), usdc(44n))).toEqual([])
    expect(clues(money(65n, 75n, 20n), usdc(45n, 20n))).toEqual(['part'])
    // It goes out in two, and anyone can add them up.
    expect(clues(money(70n, 50n, 30n), usdc(40n, 10n))).toEqual(['same'])
    expect(clues(money(60n, 75n, 20n), usdc(45n, 15n))).toEqual([])
    expect(clues(money(0n, 75n), [])).toEqual([])
  })

  it('suggests a round amount only when more payments reach it', () => {
    const own = money(75n, 75n)
    expect(roundAmount(paid([75n, 50n]), own, 75n * USDC)).toBe(50n * USDC)
    expect(roundAmount(paid([75n, 60n]), own, 75n * USDC)).toBe(50n * USDC)
    // Nobody else is between 50 and 75, or those aren't approved, so it changes nothing.
    expect(roundAmount(paid([75n, 20n]), own, 75n * USDC)).toBeUndefined()
    expect(roundAmount(paid([75n, 50n], 1), own, 75n * USDC)).toBeUndefined()
    // The wallet received 50 too, so that amount would be another clue.
    expect(roundAmount(paid([75n, 50n]), money(125n, 75n, 50n), 75n * USDC)).toBeUndefined()
    expect(roundAmount(paid([3n, 2n, 1n]), own, 3n * USDC)).toBe(2n * USDC)
    expect(roundAmount(paid([1000n, 600n]), own, 1000n * USDC)).toBe(500n * USDC)
    expect(roundAmount(paid([1n, 1n]), own, USDC)).toBeUndefined()
    expect(roundAmount([], own, 75n * USDC)).toBeUndefined()
  })

  it('judges a round amount by the transfers it would take', () => {
    const log = paid([40n, 45n, 75n, 60n])
    const own = money(75n, 40n, 45n)
    // 50 would also go out with a transfer of 40, so nothing changes for the biggest one.
    const halves = (x: bigint) => (x > 40n * USDC ? [40n * USDC, x - 40n * USDC] : [x])
    expect(suggested(log, own, usdc(40n, 35n), halves)).toBeUndefined()
    // With one transfer of 50 there are fewer payments behind it, and with small ones there are more.
    const small = (x: bigint) => [x / 2n, x / 2n]
    expect(suggested(log, own, usdc(42n, 33n), (x) => [x])).toBeUndefined()
    expect(suggested(log, own, usdc(42n, 33n), small)).toBe(50n * USDC)
  })
})

it('a Galeon account is any address that registered', () => {
  const log = [{ kind: 'key', owner: 5n } as WalletEvent, deposit(5n)]
  expect(isAccount(log, 5n)).toBe(true)
  expect(isAccount(log, 6n)).toBe(false)
  expect(isAccount([], 5n)).toBe(false)
})

describe('before a send, in the app', () => {
  const at = (address: bigint) => formatAddress(address)
  async function opened() {
    const all = await world()
    const watch = watched()
    const services = { vault: line(all.vault).vault, prover: watch.prover }
    const app = new App(services, () => {})
    expect(app.preview({ amount: 'all' })).toMatchObject({ transfers: 0, clues: [] })
    expect(app.sentTo(SHOP)).toBe(false)
    await app.create()
    return { ...all, app, watch, owner: BigInt(app.address!) }
  }

  it('counts on the device, without asking anyone', async () => {
    const { app, vault, wallet, pay, owner, organisation } = await opened()
    await pay(owner, 75n * USDC)
    const luis = await wallet()
    await pay(luis.owner, 60n * USDC)
    await pay(luis.owner, 80n * USDC)
    await organisation.pay(luis.owner, 90n * USDC) // not approved
    await app.home()
    const asked = [vi.spyOn(vault, 'history'), vi.spyOn(vault, 'viewingKey')]
    const same = { transfers: 1, clues: ['same', 'everything'] }
    expect(app.preview({ amount: 'all' })).toEqual({ ...same, others: 2, round: undefined })
    expect(app.preview({ amount: '40' })).toMatchObject({ others: 2, clues: [] })
    expect(app.preview({ amount: '80' })).toEqual({ transfers: 0, clues: [] })
    expect(app.preview({ amount: 'x' })).toMatchObject({ transfers: 0, others: undefined })
    expect(app.sentTo(SHOP)).toBe(false)
    expect(app.destinationProblem(at(luis.owner))).toBe('account address')
    // The code he shares to get paid, as someone would paste it.
    expect(app.destinationProblem(` ${encodeCode(luis.owner, 31337n)}`)).toBe('account address')
    for (const spy of asked) expect(spy).not.toHaveBeenCalled()
  })

  it('knows from the history alone where this wallet sent money', async () => {
    const { app, vault, wallet, pay, owner } = await opened()
    await pay(owner, 75n * USDC)
    await app.home()
    for (const [amount, to] of [
      ['30', SHOP],
      ['all', SHOP + 1n],
    ] as const) {
      expect(app.sentTo(to)).toBe(false)
      app.openWithdraw()
      await app.withdraw({ amount, destination: at(to) })
      expect(app.state.screen).toMatchObject({ name: 'done', destination: to })
      expect(app.sentTo(to)).toBe(true)
      await app.home()
    }
    expect(vault.paidTo(SHOP)).toBe(30n * USDC)
    expect(vault.paidTo(SHOP + 1n)).toBe(45n * USDC)
    expect(app.sentTo(SHOP)).toBe(true)
    expect(app.sentTo(SHOP + 2n)).toBe(false)
    // Nobody else can tell, because the change is made with this wallet's keys.
    const luis = await wallet()
    await luis.view()
    expect(luis.sentTo(SHOP)).toBe(false)
  })

  it('sends nothing to a Galeon account, also if it registered a moment ago', async () => {
    const { app, vault, watch, wallet, pay, owner } = await opened()
    await pay(owner, 75n * USDC)
    await app.home()
    app.openWithdraw()
    const late = await wallet()
    const destination = at(late.owner)
    expect(app.destinationProblem(destination)).toBeUndefined() // the app hasn't read it yet
    await app.withdraw({ amount: 'all', destination })
    expect(app.state.screen).toMatchObject({ name: 'withdraw', problem: 'account address' })
    await app.withdraw({ amount: 'all', destination })
    expect(app.state.screen).toMatchObject({ problem: 'account address' })
    expect([watch.seen.proofs, vault.paidTo(late.owner)]).toEqual([0, 0n])
    await app.withdraw({ amount: 'all', destination: at(SHOP) })
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })
})

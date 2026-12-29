// SPDX-License-Identifier: GPL-3.0-or-later
import { WalletError } from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { ConnectionError } from '../src/vault/vault.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { type Progress, Withdrawal } from '../src/wallet/withdrawal.js'
import { SHOP, USDC, line, refusal, watched, world } from './setup.js'

/** A wallet holding `values`, on a line that can be cut and a prover that is watched. */
async function ready(...values: bigint[]) {
  const all = await world()
  const wire = line(all.vault)
  const watch = watched()
  const ana = await WalletSession.create(wire.vault, watch.prover, newPhrase())
  for (const value of values) await all.pay(ana.owner, value * USDC)
  const steps: string[] = []
  const report = ({ step, part, parts }: Progress) => steps.push(`${step} ${part}/${parts}`)
  const withdraw = async (amount: bigint | 'all') => {
    const withdrawal = await Withdrawal.plan(ana, amount, SHOP)
    return { withdrawal, run: () => withdrawal.run(report) }
  }
  const paid = () => all.vault.paidTo(SHOP) / USDC
  return { ...all, wire, watch, ana, steps, withdraw, paid }
}

/** Whether the failed `run` may have gone through. Fails if it didn't fail. */
async function unanswered(run: Promise<unknown>): Promise<boolean> {
  const err = await run.then(
    () => new Error('it went through'),
    (reason: unknown) => reason
  )
  if (err instanceof ConnectionError) return err.unanswered
  throw err
}

describe('withdrawing', () => {
  it('takes part of the money, then all the rest', async () => {
    const { ana, withdraw, paid, steps } = await ready(75n)
    const part = await withdraw(30n * USDC)
    expect(part.withdrawal.sent).toBe(0n)
    await part.run()
    expect(part.withdrawal.sent).toBe(30n * USDC)
    expect(paid()).toBe(30n)
    expect(await ana.view()).toMatchObject({ balance: 45n * USDC, available: 45n * USDC })

    await (await withdraw('all')).run()
    expect(paid()).toBe(75n)
    expect(await ana.view()).toMatchObject({ balance: 0n, available: 0n })
    expect(steps).toEqual(['prepare 1/1', 'send 1/1', 'prepare 1/1', 'send 1/1'])
  })

  it('empties several payments one after the other', async () => {
    const { ana, withdraw, paid, steps } = await ready(20n, 50n)
    const { withdrawal, run } = await withdraw('all')
    expect(withdrawal.amount).toBe(70n * USDC)
    await run()
    expect(paid()).toBe(70n)
    expect((await ana.view()).balance).toBe(0n)
    expect(steps).toEqual(['prepare 1/2', 'send 1/2', 'prepare 2/2', 'send 2/2'])
  })

  it('leaves a payment that waits for approval', async () => {
    const { ana, organisation, withdraw, paid } = await ready(20n)
    await organisation.pay(ana.owner, 50n * USDC)
    expect(await refusal(withdraw(21n * USDC))).toBe('waiting for approval')
    await (await withdraw('all')).run()
    expect(paid()).toBe(20n)
    expect(await ana.view()).toMatchObject({ balance: 50n * USDC, available: 0n })
  })
})

describe('without a connection', () => {
  it('sends nothing, then sends the same proof', async () => {
    const { wire, watch, withdraw, paid } = await ready(75n)
    const { withdrawal, run } = await withdraw('all')
    watch.meanwhile(async () => wire.offline())
    expect(await unanswered(run())).toBe(false)
    expect(withdrawal.sent).toBe(0n)
    expect(paid()).toBe(0n)
    wire.restore()
    await run()
    expect(paid()).toBe(75n)
    expect(watch.seen.proofs).toBe(1)
  })

  it('finds out that a withdrawal went through when its answer was lost', async () => {
    const { wire, watch, withdraw, paid } = await ready(75n)
    const { withdrawal, run } = await withdraw(30n * USDC)
    wire.cutAfter()
    expect(await unanswered(run())).toBe(true)
    // Still nobody knows, however many times it is tried without a connection.
    expect(await unanswered(run())).toBe(true)
    wire.restore()
    await run()
    expect(withdrawal.sent).toBe(30n * USDC)
    expect(paid()).toBe(30n)
    expect(watch.seen.proofs).toBe(1)
  })

  it('knows it went through when only the answer was lost', async () => {
    const { wire, watch, withdraw, paid } = await ready(75n)
    const { withdrawal, run } = await withdraw(30n * USDC)
    wire.loseAnswer()
    await run()
    expect(withdrawal.sent).toBe(30n * USDC)
    expect(paid()).toBe(30n)
    expect(watch.seen.proofs).toBe(1)
  })

  it('keeps a lost answer open when the vault itself misbehaves', async () => {
    const { wire, vault, withdraw, paid } = await ready(75n)
    const { run } = await withdraw('all')
    wire.cutAfter()
    expect(await unanswered(run())).toBe(true)
    wire.restore()
    const read = vi.spyOn(vault, 'history').mockRejectedValue(new WalletError('final state'))
    expect(await unanswered(run())).toBe(true)
    read.mockRestore()
    await run()
    expect(paid()).toBe(75n)
  })

  it('sends again a withdrawal that never arrived', async () => {
    const { wire, watch, withdraw, paid } = await ready(75n)
    const { run } = await withdraw('all')
    wire.cutBefore()
    expect(await unanswered(run())).toBe(true)
    expect(paid()).toBe(0n)
    wire.restore()
    await run()
    expect(paid()).toBe(75n)
    expect(watch.seen.proofs).toBe(1)
  })

  it('carries on from the part it was at', async () => {
    const { wire, watch, withdraw, paid } = await ready(20n, 50n)
    const { withdrawal, run } = await withdraw('all')
    watch.meanwhile(async () => watch.seen.proofs === 2 && wire.offline())
    expect(await unanswered(run())).toBe(false)
    expect(withdrawal.sent).toBe(50n * USDC)
    wire.restore()
    await run()
    expect(paid()).toBe(70n)
    expect(watch.seen.proofs).toBe(2)
  })
})

describe('when the vault changes while the proof is made', () => {
  it('proves again by itself', async () => {
    const { watch, wallet, withdraw, paid, steps } = await ready(75n)
    const { run } = await withdraw('all')
    watch.meanwhile(async () => watch.seen.proofs === 1 && wallet())
    await run()
    expect(paid()).toBe(75n)
    expect(steps).toEqual(['prepare 1/1', 'send 1/1', 'prepare again 1/1', 'send 1/1'])
  })

  it('stops after the second time, and can be tried again', async () => {
    const { watch, wallet, withdraw, paid } = await ready(75n)
    const { run } = await withdraw('all')
    watch.meanwhile(() => wallet())
    expect(await refusal(run())).toBe('old root')
    expect(watch.seen.proofs).toBe(2)
    expect(paid()).toBe(0n)
    watch.meanwhile()
    await run()
    expect(paid()).toBe(75n)
  })
})

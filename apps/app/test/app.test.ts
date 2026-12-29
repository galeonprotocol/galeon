// SPDX-License-Identifier: GPL-3.0-or-later
import { ProverError } from '@galeon/prover'
import { type Prover, WalletError } from '@galeon/wallet-core'
import { describe, expect, it } from 'vitest'
import { App, type AppState, type Services, TEST_PAYMENT } from '../src/app/app.js'
import { formatAddress } from '../src/app/format.js'
import { problemOf } from '../src/app/problem.js'
import { NotSent } from '../src/chain/sender.js'
import { ConnectionError } from '../src/vault/vault.js'
import { SHOP, line, watched, world } from './setup.js'

const ALL = { amount: 'all', destination: formatAddress(SHOP) } as const

async function opened(change: Partial<Services> = {}) {
  const all = await world()
  const wire = line(all.vault)
  const watch = watched()
  const { promise: approval, resolve: approve } = Promise.withResolvers<void>()
  const services: Services = {
    vault: wire.vault,
    prover: watch.prover,
    pay: async (owner, value) => {
      const tx = await all.organisation.pay(owner, value)
      return { approved: approval.then(async () => void (await all.approvals.review(tx))) }
    },
    ...change,
  }
  const seen: AppState[] = []
  const app = new App(services, (state) => seen.push(state))
  const screens = () => seen.map((s) => s.screen.name).filter((x, i, xs) => x !== xs[i - 1])
  const received = async () => {
    await app.create()
    approve()
    await app.receive()
  }
  return { ...all, app, seen, screens, wire, watch, approve, received }
}

describe('the journey', () => {
  it('goes from an empty wallet to a finished withdrawal', async () => {
    const { app, vault, screens, received } = await opened()
    expect(app.open).toBe(false)
    await received()
    expect(app.open).toBe(true)
    expect(app.state).toMatchObject({ paying: false, wallet: { available: TEST_PAYMENT } })
    app.openWithdraw()
    await app.withdraw(ALL)
    const done = { name: 'done', amount: TEST_PAYMENT, destination: SHOP }
    expect(app.state).toMatchObject({ screen: done, wallet: { balance: 0n } })
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
    await app.home()
    expect(screens()).toEqual(['wait', 'home', 'withdraw', 'wait', 'done', 'home'])
  })

  it('shows a payment before it is approved, and keeps it in the wallet', async () => {
    const { app, seen, approve } = await opened()
    await app.create()
    const payment = app.receive()
    await expect.poll(() => app.state.wallet.balance, { timeout: 20_000 }).toBe(TEST_PAYMENT)
    expect(app.state).toMatchObject({ paying: true, wallet: { available: 0n } })
    app.openWithdraw()
    expect(app.state.screen.name).toBe('home')
    approve()
    await payment
    expect(seen.at(-1)).toMatchObject({ paying: false, wallet: { available: TEST_PAYMENT } })
  })

  it('ignores a second tap and calls that make no sense yet', async () => {
    const { app, vault, received } = await opened()
    await Promise.all([app.receive(), app.home(), app.withdraw(ALL), app.retry()])
    expect(app.state.screen.name).toBe('start')
    await Promise.all([received(), app.create()])
    await app.create()
    app.openWithdraw()
    await Promise.all([app.withdraw(ALL), app.withdraw(ALL), app.home()])
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
    expect(app.state.screen.name).toBe('done')
  })
})

describe('problems', () => {
  it('asks again for a wrong amount or destination', async () => {
    const { app, received, vault } = await opened()
    await received()
    app.openWithdraw()
    const cases = [
      [{ amount: '' }, 'amount'],
      [{ amount: '0' }, 'amount'],
      [{ amount: '75,01' }, 'balance'],
      [{ destination: '0x12' }, 'address'],
    ] as const
    for (const [change, problem] of cases) {
      await app.withdraw({ ...ALL, ...change })
      expect(app.state.screen).toEqual({ name: 'withdraw', problem })
    }
    await app.withdraw({ ...ALL, amount: '75,00' })
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
  })

  it('stays on the first screen without a connection', async () => {
    const { app, wire } = await opened()
    wire.offline()
    await app.create()
    expect(app.state.screen).toEqual({ name: 'start', problem: 'offline' })
    expect(app.open).toBe(false)
  })

  it('has its own message for a wallet that may or may not be registered', async () => {
    const lost = async () => {
      throw new ConnectionError(true)
    }
    const { vault } = await opened()
    const services = { prover: watched().prover, vault: { ...line(vault).vault, register: lost } }
    const other = new App(services, () => {})
    await other.create()
    expect(other.state.screen).toEqual({ name: 'start', problem: 'create' })
  })

  it('says so when a payment or the balance cannot be read', async () => {
    const { app, wire, approve } = await opened()
    await app.create()
    approve()
    wire.offline()
    await app.receive()
    expect(app.state).toMatchObject({ paying: false, paymentProblem: 'offline' })
    await app.home()
    expect(app.state.screen).toEqual({ name: 'home', problem: 'offline' })
    app.openWithdraw()
    expect(app.state.screen.name).toBe('home')
    wire.restore()
    await app.home()
    expect(app.state.screen).toEqual({ name: 'home' })
    expect(app.state.wallet.balance).toBe(TEST_PAYMENT)
  })

  it('does not leave a withdrawal nobody knows about', async () => {
    const { app, wire, vault, received } = await opened()
    await received()
    app.openWithdraw()
    wire.cutAfter()
    await app.withdraw(ALL)
    const stopped = { name: 'stopped', problem: 'unknown', sent: 0n, amount: TEST_PAYMENT }
    expect(app.state.screen).toEqual(stopped)
    await app.home()
    expect(app.state.screen).toEqual(stopped)
    wire.restore()
    await app.retry()
    expect(app.state.screen.name).toBe('done')
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
  })

  it('stops with the money in place when a file is wrong, and goes home', async () => {
    let broken = true
    const watch = watched()
    const prover: Prover = {
      prove: async (circuit, input) => {
        if (broken) throw new ProverError('artifact hash')
        return watch.prover.prove(circuit, input)
      },
    }
    const { app, received, vault } = await opened({ prover })
    await received()
    app.openWithdraw()
    await app.withdraw(ALL)
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'file', sent: 0n })
    await app.home()
    expect(app.state.wallet.available).toBe(TEST_PAYMENT)
    broken = false
    app.openWithdraw()
    await app.withdraw(ALL)
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
  })

  it('has a message for errors it does not know', () => {
    expect(problemOf(new Error('x'))).toBe('failed')
    expect(problemOf(new NotSent('busy'))).toBe('sender')
    expect(problemOf(new WalletError('spent'))).toBe('spent')
    expect(problemOf(new ProverError('timeout'))).toBe('failed')
    expect(problemOf(new ProverError('artifact download'))).toBe('download')
  })
})

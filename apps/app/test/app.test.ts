// SPDX-License-Identifier: GPL-3.0-or-later
import { ProverError } from '@galeon/prover'
import { type Prover, Trees, WalletError, vaultStateOf } from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { App, type AppState, type Services } from '../src/app/app.js'
import { formatAddress } from '../src/app/format.js'
import { problemOf } from '../src/app/problem.js'
import { NotSent } from '../src/chain/sender.js'
import { ConnectionError, type Vault } from '../src/vault/vault.js'
import { SHOP, VAULT, line, watched, world } from './setup.js'

const TEST_PAYMENT = 75_000_000n
const ALL = { amount: 'all', destination: formatAddress(SHOP) } as const

async function opened(change: Partial<Services> = {}) {
  const all = await world()
  const wire = line(all.vault)
  const watch = watched()
  const services: Services = { vault: wire.vault, prover: watch.prover, ...change }
  const seen: AppState[] = []
  const app = new App(services, (state) => seen.push(state))
  const screens = () => seen.map((s) => s.screen.name).filter((x, i, xs) => x !== xs[i - 1])
  /** A wallet with an approved payment, which the app finds by itself. */
  const received = async () => {
    await app.create()
    await all.pay(BigInt(app.address!), TEST_PAYMENT)
    await app.check()
  }
  return { ...all, app, seen, screens, wire, watch, received }
}

describe('the journey', () => {
  it('goes from an empty wallet to a finished withdrawal', async () => {
    const { app, vault, screens, received } = await opened()
    expect(app.open).toBe(false)
    await received()
    expect(app.open).toBe(true)
    expect(app.state.wallet.available).toBe(TEST_PAYMENT)
    app.openWithdraw()
    await app.withdraw(ALL)
    const done = { name: 'done', amount: TEST_PAYMENT, destination: SHOP }
    expect(app.state).toMatchObject({ screen: done, wallet: { balance: 0n } })
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
    await app.home()
    expect(screens()).toEqual(['wait', 'home', 'withdraw', 'wait', 'done', 'home'])
  })

  it('shows a payment before it is approved, and keeps it in the wallet', async () => {
    const { app, organisation, approvals } = await opened()
    await app.create()
    const tx = await organisation.pay(BigInt(app.address!), TEST_PAYMENT)
    await app.check()
    expect(app.state.wallet).toMatchObject({ balance: TEST_PAYMENT, available: 0n })
    app.openWithdraw()
    expect(app.state.screen.name).toBe('home')
    await approvals.review(tx)
    await app.check()
    expect(app.state.wallet.available).toBe(TEST_PAYMENT)
  })

  it('ignores a second tap and calls that make no sense yet', async () => {
    const { app, vault, received } = await opened()
    await Promise.all([app.check(), app.home(), app.withdraw(ALL), app.retry()])
    expect(app.state.screen.name).toBe('start')
    await Promise.all([app.create(), app.create()])
    await received()
    await app.create()
    app.openWithdraw()
    await Promise.all([app.withdraw(ALL), app.withdraw(ALL), app.home()])
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
    expect(app.state.screen.name).toBe('done')
  })
})

describe('the other screens', () => {
  it('open from the first screen or from home, and never leave a wallet behind', async () => {
    const { app } = await opened()
    app.openReceive()
    app.openActivity()
    expect(app.state.screen.name).toBe('start')
    app.openRestore()
    expect(app.state.screen.name).toBe('restore')
    app.start()
    await app.create()
    app.openRestore()
    app.start()
    expect(app.state.screen.name).toBe('home')
    for (const [open, name] of [
      [() => app.openReceive(), 'receive'],
      [() => app.openActivity(), 'activity'],
    ] as const) {
      open()
      expect(app.state.screen.name).toBe(name)
      await app.home()
      expect(app.state.screen.name).toBe('home')
    }
  })
})

describe('what a withdrawal needs', () => {
  it('is fetched once the wallet exists, and the screen does not wait for it', async () => {
    const prepare = vi.fn(() => new Promise<void>(() => {}))
    const { app, wire, received, vault } = await opened({ prepare })
    wire.offline()
    await app.create()
    expect(prepare).not.toHaveBeenCalled()
    wire.restore()
    await received()
    expect(app.state.screen.name).toBe('home')
    expect(prepare).toHaveBeenCalledTimes(1)
    app.openWithdraw()
    await app.withdraw(ALL)
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
  })

  it('says nothing if that fails, because the withdrawal tries again', async () => {
    const prepare = () => Promise.reject(new ProverError('artifact download'))
    const { app, seen, received, vault } = await opened({ prepare })
    await received()
    expect(seen.some((s) => 'problem' in s.screen && s.screen.problem)).toBe(false)
    app.openWithdraw()
    await app.withdraw(ALL)
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
  })
})

describe('the balance on the screen', () => {
  it('is what "all" sends, also when more is approved while the form is open', async () => {
    const { app, vault, pay, received } = await opened()
    await received()
    app.openWithdraw()
    expect(app.state.screen).toMatchObject({ name: 'withdraw', all: TEST_PAYMENT, small: 0n })
    await pay(BigInt(app.address!), TEST_PAYMENT)
    await app.withdraw(ALL)
    const offer = { all: 2n * TEST_PAYMENT, small: 0n }
    const more = { name: 'withdraw', problem: 'amount changed', ...offer }
    expect(app.state.screen).toEqual(more)
    expect(app.state.wallet.available).toBe(2n * TEST_PAYMENT)
    expect(vault.paidTo(SHOP)).toBe(0n)
    await app.withdraw(ALL)
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 2n * TEST_PAYMENT })
    expect(vault.paidTo(SHOP)).toBe(2n * TEST_PAYMENT)
  })

  it('keeps small payments out of "all" until the person adds them', async () => {
    const { app, vault, pay, received } = await opened()
    await received()
    const small = 400_000n
    await pay(BigInt(app.address!), small)
    await app.home()
    expect(app.state.wallet).toMatchObject({ available: TEST_PAYMENT + small, small })
    app.openWithdraw()
    expect(app.state.screen).toEqual({ name: 'withdraw', all: TEST_PAYMENT, small })
    await app.withdraw(ALL)
    expect(app.state.screen).toMatchObject({ name: 'done', amount: TEST_PAYMENT })
    await app.home()
    // Only the small one is left. It isn't lost, but it takes a decision.
    app.openWithdraw()
    expect(app.state.screen).toEqual({ name: 'withdraw', all: 0n, small })
    await app.withdraw(ALL)
    expect(app.state.screen).toMatchObject({ problem: 'only small', all: 0n, small })
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
    // Another one arrives, so the amount the person agreed to isn't the same any more.
    await pay(BigInt(app.address!), small)
    await app.withdraw({ ...ALL, small: true })
    expect(app.state.screen).toMatchObject({
      problem: 'amount changed',
      all: 0n,
      small: 2n * small,
    })
    await app.withdraw({ ...ALL, small: true })
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 2n * small })
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT + 2n * small)
  })

  it('asks before it covers an amount with small payments', async () => {
    const { app, vault, pay, received } = await opened()
    await received()
    app.openWithdraw()
    // It arrives while the form is open, so the form learns about it too.
    const small = 400_000n
    await pay(BigInt(app.address!), small)
    const form = { ...ALL, amount: '75,40' }
    await app.withdraw(form)
    const offer = { all: TEST_PAYMENT, small }
    expect(app.state.screen).toEqual({ name: 'withdraw', problem: 'needs small', ...offer })
    expect(vault.paidTo(SHOP)).toBe(0n)
    await app.withdraw({ ...form, small: true })
    expect(app.state.screen).toMatchObject({ name: 'done', amount: TEST_PAYMENT + small })
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT + small)
  })

  it('does not touch a small payment for an amount the rest covers', async () => {
    const { app, pay, received } = await opened()
    await received()
    await pay(BigInt(app.address!), 400_000n)
    await app.home()
    app.openWithdraw()
    await app.withdraw({ ...ALL, amount: '0,40' })
    expect(app.state.screen.name).toBe('done')
    expect(app.state.wallet).toMatchObject({ available: TEST_PAYMENT, small: 400_000n })
  })

  it('takes the limit for small payments as a setting', async () => {
    const all = await world()
    const services = { vault: line(all.vault).vault, prover: watched().prover }
    const app = new App(services, () => {}, undefined, TEST_PAYMENT + 1n)
    await app.create()
    await all.pay(BigInt(app.address!), TEST_PAYMENT)
    await app.home()
    expect(app.state.wallet).toMatchObject({ available: TEST_PAYMENT, small: TEST_PAYMENT })
  })

  it('is marked as old, and can not be withdrawn, until it was read again', async () => {
    const { app, wire, vault, received } = await opened()
    await received()
    expect(app.state.outdated).toBe(false)
    app.openWithdraw()
    // The connection fails right after the withdrawal, so the balance can't be read.
    const read = vault.history.bind(vault)
    const spy = vi.spyOn(vault, 'history')
    spy.mockImplementation(async () => {
      if (vault.paidTo(SHOP) && spy.mock.results.length > 4) throw new ConnectionError()
      return read()
    })
    await app.withdraw(ALL)
    spy.mockImplementation(() => Promise.reject(new ConnectionError()))
    await app.home()
    expect(app.state).toMatchObject({ outdated: true, screen: { problem: 'offline' } })

    const { promise: answer, resolve } = Promise.withResolvers<void>()
    spy.mockImplementation(() => answer.then(read))
    const going = app.home()
    expect(app.state).toMatchObject({ outdated: true, screen: { name: 'home' } })
    app.openWithdraw()
    expect(app.state.screen.name).toBe('home')
    resolve()
    await going
    expect(app.state).toMatchObject({ outdated: false, wallet: { balance: 0n } })
    wire.restore()
  })

  it('never shows what there was before as what is left', async () => {
    const { app, seen, watch, vault, pay, received } = await opened()
    await received()
    // A look for news starts at home. It ends while the proof is made, with another payment.
    const { promise: answer, resolve } = Promise.withResolvers<void>()
    const read = vault.history.bind(vault)
    vi.spyOn(vault, 'history').mockImplementationOnce(() => answer.then(read))
    const looking = app.check()
    app.openWithdraw()
    watch.meanwhile(async () => {
      watch.meanwhile()
      await pay(BigInt(app.address!), TEST_PAYMENT)
      resolve()
      await looking
      expect(app.state).toMatchObject({ outdated: true, wallet: { balance: 2n * TEST_PAYMENT } })
    })
    await app.withdraw(ALL)
    const done = seen.filter(({ screen }) => screen.name === 'done')
    expect(done[0].outdated).toBe(true)
    for (const { outdated, wallet } of done) {
      if (!outdated) expect(wallet.balance).toBe(TEST_PAYMENT)
    }
    expect(app.state.outdated).toBe(false)
  })

  it('stays as it is during the regular look for news', async () => {
    const { app, vault, received } = await opened()
    await received()
    const { promise: answer, resolve } = Promise.withResolvers<void>()
    const read = vault.history.bind(vault)
    vi.spyOn(vault, 'history').mockImplementation(() => answer.then(read))
    const looking = app.check()
    expect(app.state.outdated).toBe(false)
    resolve()
    await looking
  })

  it('comes with a notice about payments the wallet could not use', async () => {
    const { app, vault, received } = await opened()
    await received()
    expect(app.state.wallet.setAside).toBe(0)
    const read = vault.history.bind(vault)
    const { log } = await read()
    const last = log.at(-1)!
    const deposit = log.find((e) => e.kind === 'deposit')!
    const position = { height: last.height + 1, tx: 'ab'.repeat(32) }
    const outputs = (cm: bigint) => [{ ...deposit.outputs[0], cm, leaf: 1 }]
    // The same payment again, which only counts once, and rubbish that nobody can attribute.
    const again = { ...deposit, ...position, outputs: outputs(deposit.outputs[0].cm) }
    const rubbish = {
      ...{ ...deposit, height: last.height + 2, tx: 'cd'.repeat(32), envelopes: ['02'] },
      ...{ outputs: [{ ...deposit.outputs[0], cm: 5n, leaf: 2 }], publicSignals: undefined },
      context: undefined,
    }
    const odd = [...log, again, rubbish]
    vi.spyOn(vault, 'history').mockImplementation(async () => ({
      ...(await read()),
      log: odd,
      state: vaultStateOf(Trees.of(odd), odd),
    }))
    await app.home()
    expect(app.state.wallet).toMatchObject({ balance: TEST_PAYMENT, setAside: 1 })
    expect(app.state.wallet.payments).toHaveLength(1)
  })
})

describe('a vault that never answers', () => {
  const never = () => new Promise<never>(() => {})
  const limits = { read: 300, send: 300 }

  it('lets go of the wait screen, and does not say that nothing was sent', async () => {
    const all = await world()
    const vault: Vault = {
      ...line(all.vault).vault,
      withdraw: never,
    }
    const app = new App({ vault, prover: watched().prover }, () => {}, { ...limits, read: 20_000 })
    await app.create()
    await all.pay(BigInt(app.address!), TEST_PAYMENT)
    await app.home()
    app.openWithdraw()
    await app.withdraw(ALL)
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'unknown' })
  })

  it('does not hold the first screen or the balance either', async () => {
    const { vault } = await opened()
    const near = line(vault).vault
    const services = (change: Partial<Vault>) => ({
      ...{ vault: { ...near, ...change }, prover: watched().prover },
    })
    const mute = new App(services({ register: never }), () => {}, limits)
    await mute.create()
    expect(mute.state.screen).toEqual({ name: 'start', problem: 'create' })
    const silent = new App(services({ viewingKey: never }), () => {}, limits)
    await silent.create()
    expect(silent.state.screen).toEqual({ name: 'start', problem: 'create' })
    const blind = new App(services({ history: never }), () => {}, limits)
    await blind.create()
    await blind.home()
    expect(blind.state.screen).toEqual({ name: 'home', problem: 'offline' })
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
      expect(app.state.screen).toMatchObject({ name: 'withdraw', problem })
    }
    await app.withdraw({ ...ALL, amount: '75,00' })
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
  })

  it('does not withdraw to the address people pay, to the vault or to nobody', async () => {
    const { app, watch, received } = await opened()
    await received()
    app.openWithdraw()
    await app.withdraw({ amount: 'all', destination: app.address! })
    expect(app.state.screen).toMatchObject({ name: 'withdraw', problem: 'own address' })
    await app.withdraw({ amount: 'all', destination: formatAddress(VAULT.vault) })
    expect(app.state.screen).toMatchObject({ name: 'withdraw', problem: 'vault address' })
    await app.withdraw({ amount: 'all', destination: formatAddress(0n) })
    expect(app.state.screen).toMatchObject({ name: 'withdraw', problem: 'address' })
    expect(watch.seen.proofs).toBe(0)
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

  it('says so when the balance cannot be read, and finds the payment later', async () => {
    const { app, wire, pay } = await opened()
    await app.create()
    await pay(BigInt(app.address!), TEST_PAYMENT)
    wire.offline()
    await app.check()
    expect(app.state.screen).toEqual({ name: 'home', problem: 'offline' })
    await app.home()
    expect(app.state.screen).toEqual({ name: 'home', problem: 'offline' })
    app.openWithdraw()
    expect(app.state.screen.name).toBe('home')
    wire.restore()
    await app.check()
    expect(app.state.screen).toEqual({ name: 'home' })
    expect(app.state.wallet.balance).toBe(TEST_PAYMENT)
  })

  it('does not leave a withdrawal nobody knows about', async () => {
    const { app, wire, vault, received } = await opened()
    await received()
    app.openWithdraw()
    wire.cutAfter()
    await app.withdraw(ALL)
    const stopped = {
      ...{ name: 'stopped', problem: 'unknown', sent: 0n, amount: TEST_PAYMENT },
      inPublic: false,
    }
    expect(app.state.screen).toEqual(stopped)
    await app.home()
    expect(app.state.screen).toEqual(stopped)
    wire.restore()
    await app.retry()
    expect(app.state.screen.name).toBe('done')
    expect(vault.paidTo(SHOP)).toBe(TEST_PAYMENT)
  })

  it('says the money went out when only the answer was lost', async () => {
    const { app, wire, vault, received, screens } = await opened()
    await received()
    app.openWithdraw()
    wire.loseAnswer()
    await app.withdraw(ALL)
    const done = { name: 'done', amount: TEST_PAYMENT, destination: SHOP }
    expect(app.state).toMatchObject({ screen: done, wallet: { balance: 0n } })
    expect(screens()).not.toContain('stopped')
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

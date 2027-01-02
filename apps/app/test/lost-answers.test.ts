// SPDX-License-Identifier: GPL-3.0-or-later
// What the app does and says when nobody knows whether a withdrawal went out.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { App } from '../src/app/app.js'
import { formatAddress } from '../src/app/format.js'
import { ConnectionError, type VaultHistory } from '../src/vault/vault.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { Withdrawal } from '../src/wallet/withdrawal.js'
import { SHOP, USDC, deviceClock, prover, refusal, watched } from './setup.js'
import { CALM, type Fate, UnrulyVault } from './unruly-vault.js'

beforeAll(() => deviceClock())
afterAll(() => void vi.useRealTimers())

const THIRTY = { amount: '30', destination: formatAddress(SHOP) }

/** An app at the withdrawal form, holding `values`. */
async function atTheForm(vault: UnrulyVault, ...values: bigint[]) {
  const app = new App({ vault, prover }, () => {})
  await app.create()
  for (const value of values) await vault.fund(BigInt(app.address!), value * USDC)
  await app.home()
  app.openWithdraw()
  return app
}

/** The first call meets `fate`, and the rest go well. Reads are `behind` meanwhile. */
function once(vault: UnrulyVault, fate: Fate, behind = 0): void {
  let first = true
  vault.luck = {
    ...CALM,
    fate: () => {
      const now = first ? fate : 'lands'
      first = false
      return now
    },
    behind: () => behind,
  }
}

describe('a withdrawal whose answer was lost', () => {
  for (const rootFirst of [true, false]) {
    it(`is not paid from another payment (root checked first: ${rootFirst})`, async () => {
      const vault = new UnrulyVault({ rootFirst, oldRoots: 0 })
      const app = await atTheForm(vault, 30n, 30n)
      once(vault, 'silent', 1) // it lands, and the reads don't show it yet
      await app.withdraw(THIRTY)
      const unknown = { name: 'stopped', problem: 'unknown', sent: 0n }
      expect(app.state.screen).toMatchObject(unknown)
      // Trying again meets a vault that has moved on. That says nothing about the first call.
      await app.retry()
      expect(app.state.screen).toMatchObject(unknown)
      await app.home()
      expect(app.state.screen).toMatchObject(unknown)
      vault.luck = CALM
      await app.retry()
      expect(app.state.screen).toMatchObject({ name: 'done', amount: 30n * USDC })
      expect(vault.payouts).toHaveLength(1)
    })
  }

  it('is found before anything is proved again', async () => {
    const vault = new UnrulyVault()
    let proofs = 0
    const counting = {
      prove: (...args: Parameters<typeof prover.prove>) => (proofs++, prover.prove(...args)),
    }
    const ana = await WalletSession.create(vault, counting, newPhrase())
    await vault.fund(ana.owner, 30n * USDC)
    const run = await Withdrawal.plan(ana, 'all', SHOP)
    once(vault, 'silent', 1)
    await expect(run.run(() => {})).rejects.toMatchObject({ unanswered: true })
    await expect(run.run(() => {})).rejects.toMatchObject({ unanswered: true })
    const before = proofs
    vault.luck = CALM
    await run.run(() => {})
    expect(proofs).toBe(before)
    expect(vault.payouts).toHaveLength(1)
  })

  it('counts each part once, however often the person checks', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    once(vault, 'silent', 1) // the first part lands, and the reads don't show it yet
    await app.withdraw({ ...THIRTY, amount: 'all' })
    expect(app.state.screen).toMatchObject({ problem: 'unknown', sent: 0n })
    vault.luck = { ...CALM, fate: () => 'lost' } // the second part never arrives
    const taps = [app.retry(), app.retry()]
    expect(app.state.screen).toMatchObject({ name: 'wait', task: { step: 'check' } })
    await Promise.all(taps)
    expect(app.state.screen).toMatchObject({ problem: 'unknown', sent: 30n * USDC })
    vault.luck = CALM
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 60n * USDC })
    expect(vault.payouts).toHaveLength(2)
  })

  it('stays open while it can still land, and is over once its time has passed', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    vault.luck = { ...CALM, fate: () => 'lost' }
    await app.withdraw(THIRTY)
    expect(app.state.screen).toMatchObject({ problem: 'unknown' })
    vault.luck = { ...CALM, fate: () => 'unsent' }
    await app.retry()
    expect(app.state.screen).toMatchObject({ problem: 'unknown' })
    vault.wait(1800)
    // The vault takes it no longer, so now "nothing was sent" is true and the way home is open.
    await app.retry()
    expect(app.state.screen).toMatchObject({ problem: 'expired', sent: 0n })
    await app.home()
    expect(app.state.screen).toEqual({ name: 'home' })
    expect(vault.payouts).toHaveLength(0)
  })

  it('is over in time also while the sender never answers, and sends nothing on its own', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    let sends = 0
    vault.luck = { ...CALM, fate: () => (sends++, 'lost') }
    await app.withdraw(THIRTY)
    expect(app.state.screen).toMatchObject({ problem: 'unknown' })
    vault.wait(1800)
    const before = sends
    await app.retry()
    expect(app.state.screen).toMatchObject({ problem: 'expired', sent: 0n })
    expect(sends).toBe(before)
    // Asking once more starts afresh, with a proof that the vault takes.
    vault.luck = CALM
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done' })
    expect(vault.payouts).toHaveLength(1)
  })

  it('makes no more proofs once it is too late to send them', async () => {
    const vault = new UnrulyVault()
    const watch = watched()
    const ana = await WalletSession.create(vault, watch.prover, newPhrase())
    await vault.fund(ana.owner, 30n * USDC)
    const run = await Withdrawal.plan(ana, 'all', SHOP)
    vault.luck = { ...CALM, fate: () => 'lost' }
    await expect(run.run(() => {})).rejects.toEqual(new ConnectionError(true))
    const real = vault.history.bind(vault)
    vault.history = async () => {
      const read = await real()
      return { ...read, settled: { ...read.settled, time: read.time - 900n } }
    }
    vault.wait(1900)
    for (const _ of [1, 2, 3]) {
      await expect(run.run(() => {})).rejects.toEqual(new ConnectionError(true))
    }
    expect(watch.seen.proofs).toBe(1)
    vault.wait(900)
    await expect(run.run(() => {})).rejects.toThrow('expired')
  })

  it('never gets more time by being tried again', async () => {
    // Reads show only settled blocks, a quarter of an hour old, and the sender never answers.
    const vault = new UnrulyVault({ rootFirst: true, oldRoots: 0 })
    const app = await atTheForm(vault, 30n, 30n)
    const real = vault.history.bind(vault)
    vault.history = async () => {
      const read = await real()
      const time = read.time - 900n
      return { ...read, asOf: time, settled: { ...read.settled, time } }
    }
    const deadlines = new Set<bigint>()
    const send = vault.withdraw.bind(vault)
    vault.withdraw = (call) => (deadlines.add(call.deadline), send(call))
    vault.luck = { ...CALM, fate: () => 'lost' }
    await app.withdraw(THIRTY)
    vault.stir() // so that the next try needs another proof
    vault.wait(1000)
    await app.retry()
    vault.wait(900) // its time is over, and no settled block shows that yet
    await app.retry()
    expect(app.state.screen).toMatchObject({ problem: 'unknown' })
    expect(deadlines.size).toBe(1)
    vault.wait(900)
    await app.retry()
    expect(app.state.screen).toMatchObject({ problem: 'expired', sent: 0n })
  })

  it('stays open while the last block read is older than its deadline', async () => {
    const vault = new UnrulyVault({ rootFirst: true, oldRoots: 1 })
    const app = await atTheForm(vault, 30n, 30n)
    vault.stir()
    vault.luck = { ...CALM, fate: () => 'lost', behind: () => 1 }
    await app.withdraw(THIRTY)
    vault.luck = { ...CALM, fate: () => 'unsent', behind: () => 1 }
    vault.wait(1800)
    await app.retry()
    expect(app.state.screen).toMatchObject({ problem: 'unknown' })
  })
})

describe('a payment that settles some other way', () => {
  async function ready() {
    const vault = new UnrulyVault()
    const ana = await WalletSession.create(vault, prover, newPhrase())
    await vault.fund(ana.owner, 30n * USDC)
    const run = await Withdrawal.plan(ana, 'all', SHOP)
    return { vault, ana, run: () => run.run(() => {}) }
  }

  it('is over when its money went to another address', async () => {
    const { vault, ana, run } = await ready()
    const [part] = await ana.plan('all')
    const other = await ana.prove(part, SHOP + 1n)
    vault.luck = { ...CALM, fate: () => 'lost' }
    await expect(run()).rejects.toMatchObject({ unanswered: true })
    vault.luck = CALM
    await ana.send(other)
    expect(await refusal(run())).toBe('spent')
    expect(vault.payouts).toMatchObject([{ destination: SHOP + 1n, amount: 30n * USDC }])
  })

  it('is over when its time passed before anyone answered', async () => {
    const { vault, run } = await ready()
    vault.withdraw = async () => {
      vault.wait(1800)
      throw new ConnectionError(true)
    }
    expect(await refusal(run())).toBe('expired')
  })
})

describe('looking for an earlier withdrawal', () => {
  it('does not take one to another address for this one', async () => {
    const vault = new UnrulyVault()
    const ana = await WalletSession.create(vault, prover, newPhrase())
    await vault.fund(ana.owner, 30n * USDC)
    const [part] = await ana.plan(20n * USDC)
    const mine = await ana.prove(part, SHOP)
    const other = await ana.prove(part, SHOP + 1n)
    await ana.send(mine)
    expect(await ana.find(mine)).toBeDefined()
    expect(await ana.find(other)).toBeUndefined()
    expect(await refusal(ana.send(other))).toMatch(/^(spent|old root)$/)
  })
})

describe('a read that is behind', () => {
  it('never brings back money that already went out', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 75n)
    await app.withdraw(THIRTY)
    expect(app.state.wallet.balance).toBe(45n * USDC)
    // However far behind: first by a moment, then by an hour.
    for (const seconds of [0, 3600]) {
      vault.wait(seconds)
      vault.luck = CALM
      await app.home()
      vault.luck = { ...CALM, behind: () => 1 }
      await app.home()
      expect(app.state.wallet).toMatchObject({ balance: 45n * USDC, available: 45n * USDC })
    }
    // The rest can be withdrawn meanwhile: it is the change that is spent, not the old payment.
    vault.luck = { ...CALM, behind: () => 0 }
    app.openWithdraw()
    await app.withdraw({ ...THIRTY, amount: 'all' })
    expect(vault.paid).toBe(75n * USDC)
  })

  it('says before sending how many transfers it takes', async () => {
    const app = await atTheForm(new UnrulyVault(), 30n, 30n)
    const cases = [
      ['all', 2],
      ['60', 2],
      ['30', 1],
      ['61', 0],
      ['x', 0],
    ] as const
    for (const [amount, count] of cases) expect(app.preview({ amount }).transfers).toBe(count)
  })

  it('pays a part again if the chain dropped it before the end', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    const fates: Fate[] = ['lands', 'unsent']
    vault.luck = { ...CALM, fate: () => fates.shift() ?? 'lands' }
    await app.withdraw({ ...THIRTY, amount: 'all' })
    expect(app.state.screen).toMatchObject({ name: 'stopped', sent: 30n * USDC })
    vault.replace(vault.payouts[0].height)
    expect(vault.paid).toBe(0n)
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 60n * USDC })
    expect(vault.paid).toBe(60n * USDC)
  })

  it('does not say that a dropped part was sent', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    let calls = 0
    vault.luck = {
      ...CALM,
      fate: () => {
        if (++calls === 1) return 'lands'
        if (calls === 2) vault.replace(vault.payouts[0].height)
        return 'unsent'
      },
    }
    await app.withdraw({ ...THIRTY, amount: 'all' })
    // The dropped one can still land, so the person can't leave thinking that nothing went out.
    const unknown = { name: 'stopped', problem: 'unknown', sent: 0n }
    expect(app.state.screen).toMatchObject(unknown)
    await app.home()
    expect(app.state.screen).toMatchObject(unknown)
    vault.luck = CALM
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 60n * USDC })
    expect(vault.paid).toBe(60n * USDC)
  })

  it('says that a part expired before it sends that part anew', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    const sent = vi.spyOn(vault, 'withdraw')
    let calls = 0
    vault.luck = {
      ...CALM,
      fate: () => {
        if (++calls === 1) return 'lands'
        if (calls === 2) vault.replace(vault.payouts[0].height)
        return 'lost'
      },
    }
    await app.withdraw({ ...THIRTY, amount: 'all' })
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'unknown', sent: 0n })
    vault.luck = { ...CALM, seconds: () => 0 }
    const deadlines = () => sent.mock.calls.map(([call]) => call.deadline)
    const before = deadlines()
    const [d1, d2] = [before[0], before[before.length - 1]]
    expect(d2).toBeGreaterThan(d1)
    // The first part has expired, and the second one hasn't.
    vault.wait(Number(d1 - (await vault.history()).time))
    await app.retry()
    // The second went out again as it was, and the first didn't.
    const after = deadlines().slice(before.length)
    expect(new Set(after)).toEqual(new Set([d2]))
    const half = 30n * USDC
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'expired', sent: half })
    expect(vault.paid).toBe(half)
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 60n * USDC })
    expect(vault.paid).toBe(60n * USDC)
  })

  it('sends nothing for the first time after another part expired', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    vault.luck = { ...CALM, fate: () => 'lost' }
    // The first part stops the withdrawal, so the second never went out.
    await app.withdraw({ ...THIRTY, amount: 'all' })
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'unknown', sent: 0n })
    vault.luck = CALM
    vault.wait(1800)
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'expired', sent: 0n })
    expect(vault.paid).toBe(0n)
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 60n * USDC })
    expect(vault.paid).toBe(60n * USDC)
  })

  it('stays unknown while a part is open, also when another one expired', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    const sent = vi.spyOn(vault, 'withdraw')
    let calls = 0
    vault.luck = {
      ...CALM,
      fate: () => {
        if (++calls === 1) return 'lands'
        if (calls === 2) vault.replace(vault.payouts[0].height)
        return 'lost'
      },
    }
    await app.withdraw({ ...THIRTY, amount: 'all' })
    vault.luck = { ...CALM, seconds: () => 0, fate: () => 'lost' }
    // The first part has expired. The second hasn't, and its answer gets lost again.
    vault.wait(Number(sent.mock.calls[0][0].deadline - (await vault.history()).time))
    await app.retry()
    const unknown = { name: 'stopped', problem: 'unknown', sent: 0n }
    expect(app.state.screen).toMatchObject(unknown)
    await app.home()
    expect(app.state.screen).toMatchObject(unknown)
    vault.luck = { ...CALM, seconds: () => 0 }
    await app.retry()
    const half = 30n * USDC
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'expired', sent: half })
    expect(vault.paid).toBe(half)
  })

  it('looks at every open part, also after one was spent elsewhere', async () => {
    const vault = new UnrulyVault()
    const ana = await WalletSession.create(vault, prover, newPhrase())
    for (const value of [30n, 30n]) await vault.fund(ana.owner, value * USDC)
    const withdrawal = await Withdrawal.plan(ana, 'all', SHOP)
    const run = () => refusal(withdrawal.run(() => {}))
    let calls = 0
    vault.luck = {
      ...CALM,
      fate: () => {
        if (++calls === 1) return 'lands'
        if (calls === 2) vault.replace(vault.payouts[0].height)
        return 'lost'
      },
    }
    const [first] = await ana.plan('all')
    await expect(withdrawal.run(() => {})).rejects.toMatchObject({ unanswered: true })
    vault.luck = CALM
    await ana.send(await ana.prove(first, SHOP + 1n))
    // The first can't land any more. The second still can, so it goes out before this stops.
    expect(await run()).toBe('spent')
    expect(withdrawal.sent).toBe(30n * USDC)
  })

  for (const seconds of [0n, 60n]) {
    it(`does not say done when the last look lacks a part (${seconds} s older)`, async () => {
      const vault = new UnrulyVault()
      const app = await atTheForm(vault, 30n, 30n)
      const real = vault.history.bind(vault)
      let last: VaultHistory | undefined
      const read = vi.spyOn(vault, 'history').mockImplementation(async () => {
        // The look after both parts were seen: the chain dropped them, and no later block shows it.
        if (last && vault.payouts.length === 2) vault.replace(vault.payouts[0].height)
        const { asOf } = last ?? {}
        const now = await real()
        if (vault.payouts.length === 2) last = now
        return asOf === undefined ? now : { ...now, asOf: asOf - seconds }
      })
      await app.withdraw({ ...THIRTY, amount: 'all' })
      expect(last).toBeDefined()
      expect(vault.paid).toBe(0n)
      expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'unknown' })
      read.mockRestore()
      await app.retry()
      expect(app.state.screen).toMatchObject({ name: 'done', amount: 60n * USDC })
      expect(vault.paid).toBe(60n * USDC)
    })
  }

  it('says that it could not look again at what was sent', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    const fates: Fate[] = ['lands', 'unsent']
    vault.luck = { ...CALM, fate: () => fates.shift() ?? 'lands' }
    const kept = vi.spyOn(WalletSession.prototype, 'kept').mockRejectedValueOnce(new Error('down'))
    await app.withdraw({ ...THIRTY, amount: 'all' })
    const stopped = { name: 'stopped', problem: 'offline', sent: 30n * USDC, inPublic: false }
    expect(app.state.screen).toMatchObject({ ...stopped, unchecked: true })
    kept.mockRestore()
    fates.push('unsent')
    await app.retry()
    // This time the look worked, so there is nothing to add.
    expect(app.state.screen).toEqual({ ...stopped, amount: 60n * USDC })
  })

  it('has nothing to look at again when nothing was sent', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    vault.luck = { ...CALM, fate: () => 'unsent' }
    const kept = vi.spyOn(WalletSession.prototype, 'kept').mockRejectedValue(new Error('down'))
    await app.withdraw({ ...THIRTY, amount: 'all' })
    kept.mockRestore()
    const nothing = { sent: 0n, amount: 60n * USDC, inPublic: false }
    expect(app.state.screen).toEqual({ name: 'stopped', problem: 'offline', ...nothing })
  })

  it('does not say done when the last look fails', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    const kept = vi.spyOn(WalletSession.prototype, 'kept').mockRejectedValueOnce(new Error('down'))
    await app.withdraw({ ...THIRTY, amount: 'all' })
    const all = 60n * USDC
    expect(app.state.screen).toMatchObject({ problem: 'unknown', sent: all, amount: all })
    kept.mockRestore()
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: all })
    expect(vault.payouts).toHaveLength(2)
  })

  it('sends nothing anew when a part expires while another one goes out', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    let calls = 0
    vault.luck = {
      ...CALM,
      fate: () => {
        if (++calls === 1) return 'lands'
        if (calls === 2) vault.replace(vault.payouts[0].height)
        return 'lost'
      },
    }
    await app.withdraw({ ...THIRTY, amount: 'all' })
    // The first part lands without an answer, and the look after it is late and takes an hour.
    let landed = false
    vault.luck = {
      ...CALM,
      fate: () => (landed ? 'lands' : ((landed = true), 'silent')),
      behind: () => {
        if (!landed || vault.luck.seconds() === 0) return 0
        vault.luck = { ...CALM, seconds: () => 0 }
        vault.wait(3600)
        return 1
      },
    }
    await app.retry()
    const half = 30n * USDC
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'expired', sent: half })
    expect(vault.paid).toBe(half)
  })

  it('stops if the chain keeps dropping parts', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 30n, 30n)
    vault.luck = {
      ...CALM,
      fate: () => {
        if (vault.payouts.length) vault.replace(vault.payouts[0].height)
        return 'lands'
      },
    }
    await app.withdraw({ ...THIRTY, amount: 'all' })
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'unknown' })
    vault.luck = CALM
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done' })
    expect(vault.paid).toBe(60n * USDC)
  })

  it('gives the money back if the chain dropped the withdrawal', async () => {
    const vault = new UnrulyVault()
    const app = await atTheForm(vault, 75n)
    const before = await vault.history()
    await app.withdraw(THIRTY)
    const real = vault.history.bind(vault)
    const dropped = async () => {
      const { time } = await real()
      return { ...before, time, asOf: time }
    }
    vault.history = dropped
    await app.home()
    expect(app.state.wallet.balance).toBe(75n * USDC)
  })

  it('does not hide a payment that was already on the screen', async () => {
    const vault = new UnrulyVault()
    const ana = await WalletSession.create(vault, prover, newPhrase())
    await vault.fund(ana.owner, 45n * USDC)
    const early = await vault.history()
    await vault.fund(ana.owner, 20n * USDC)
    expect((await ana.view()).balance).toBe(65n * USDC)
    const real = vault.history.bind(vault)
    vault.history = async () => early
    expect((await ana.view()).balance).toBe(65n * USDC)
    vault.history = real
    expect((await ana.view()).balance).toBe(65n * USDC)
  })

  it('is believed again after one answer with a time that makes no sense', async () => {
    const vault = new UnrulyVault()
    const ana = await WalletSession.create(vault, prover, newPhrase())
    const real = vault.history.bind(vault)
    vault.history = async () => ({ ...(await real()), asOf: 9_000_000_000n })
    expect((await ana.view()).balance).toBe(0n)
    vault.history = real
    await vault.fund(ana.owner, 20n * USDC)
    expect((await ana.view()).balance).toBe(20n * USDC)
  })

  it('is not where the time comes from', async () => {
    const vault = new UnrulyVault()
    const ana = await WalletSession.create(vault, prover, newPhrase())
    await vault.fund(ana.owner, 30n * USDC)
    const [part] = await ana.plan('all')
    const prepared = await ana.prove(part, SHOP)
    const left = prepared.call.deadline - (await vault.history()).time
    vault.wait(Number(left) - 100)
    // A later read is not replaced by the times of an earlier one.
    const real = vault.history.bind(vault)
    vault.history = async () => ({ ...(await real()), asOf: prepared.call.deadline + 60n })
    await ana.view()
    vault.history = real
    expect(await ana.outcome(prepared)).toBe('open')
  })

  it('does not say the money left when the payment is only missing', async () => {
    const vault = new UnrulyVault()
    const ana = await WalletSession.create(vault, prover, newPhrase())
    const early = await vault.history()
    await vault.fund(ana.owner, 30n * USDC)
    const [part] = await ana.plan('all')
    vault.history = async () => ({ ...early, asOf: early.asOf - 3600n })
    await expect(ana.prove(part, SHOP)).rejects.toEqual(new ConnectionError())
  })
})

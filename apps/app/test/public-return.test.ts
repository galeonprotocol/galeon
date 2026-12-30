// SPDX-License-Identifier: GPL-3.0-or-later
// A person takes a payment back in the open, with real proofs and signed transactions, over RPC.
import { describe, expect, it } from 'vitest'
import type { CircuitName } from '@galeon/wallet-core'
import { ApprovalService, Organisation } from '../scripts/lib/organisation.js'
import { App, canReturnInstead } from '../src/app/app.js'
import type { Problem } from '../src/app/problem.js'
import { formatAddress } from '../src/app/format.js'
import { galeonVault } from '../src/chain/galeon-vault.js'
import { Rpc } from '../src/chain/rpc.js'
import { NotSent } from '../src/chain/sender.js'
import {
  ConnectionError,
  RevertedError,
  type ReturnCall,
  type Vault,
  neverSent,
} from '../src/vault/vault.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { Withdrawal } from '../src/wallet/withdrawal.js'
import { callOf, encodeCall } from './double/abi.js'
import { withAccounts } from './double/accounts.js'
import { chainOver } from './double/chain.js'
import { SimulatedVault } from './double/simulated-vault.js'
import {
  PAYER,
  SHOP,
  USDC,
  VAULT,
  altered,
  deviceClock,
  prover,
  refusal,
  verify,
  world,
} from './setup.js'
import { CALM, UnrulyVault } from './unruly-vault.js'

const PAID = 75n * USDC

/** An app over RPC, with a person who can pay for gas and a payment that nobody approved. */
async function opened({ gas = true, ether }: { gas?: boolean; ether?: Vault['ether'] } = {}) {
  let clock = 1_800_000_000
  const own = new SimulatedVault({ identity: VAULT, verify, now: () => clock++ })
  const chain = chainOver(own)
  const accounts = withAccounts(chain, VAULT.chain)
  const proved: CircuitName[] = []
  const counting = {
    prove: (circuit: CircuitName, input: Parameters<typeof prover.prove>[1]) => {
      proved.push(circuit)
      return prover.prove(circuit, input)
    },
  }
  const connected = chain.connect({ rpc: new Rpc(accounts.transport, 50) })
  const calls: ReturnCall[] = []
  const relay = { down: false }
  const vault: Vault = {
    identity: connected.identity,
    history: () => connected.history(),
    viewingKey: (owner) => connected.viewingKey(owner),
    ether: ether ?? ((account) => connected.ether(account)),
    register: (owner, sign) => connected.register(owner, sign),
    publicReturn(call, sign) {
      calls.push(call)
      return connected.publicReturn(call, sign)
    },
    withdraw: (call) =>
      relay.down ? Promise.reject(new NotSent('call_not_allowed')) : connected.withdraw(call),
  }
  const app = new App({ vault, prover: counting }, () => {})
  await app.create()
  const owner = BigInt(app.address!)
  if (gas) accounts.fund(owner)
  const paying = chain.connect({ sender: chain.as(PAYER) })
  const approvals = await ApprovalService.start(paying, chain.approve, [PAYER])
  const organisation = new Organisation(paying, prover, approvals, PAYER)
  const pay = async (value = PAID, approved = false) => {
    const tx = await organisation.pay(owner, value)
    if (approved) await approvals.review(tx)
    await app.check()
  }
  const first = () => {
    const { screen } = app.state
    if (screen.name !== 'return') throw new Error(screen.name)
    return screen.notes[0].nullifier
  }
  await pay()
  const skip = (seconds: number) => void (clock += seconds)
  return {
    vault: own,
    skip,
    approvals,
    app,
    accounts,
    owner,
    pay,
    first,
    proved,
    calls,
    relay,
    connected,
  }
}

describe('taking a payment back in the open', () => {
  it('pays the person own address without an approval', async () => {
    const { app, vault, owner, first, proved, accounts } = await opened()
    expect(app.state.wallet).toMatchObject({ balance: PAID, available: 0n })
    await app.openReturn()
    await app.returnInPublic(first())
    const done = { name: 'done', amount: PAID, destination: owner, inPublic: true }
    expect(app.state).toMatchObject({ screen: done, wallet: { balance: 0n } })
    expect(vault.paidTo(owner)).toBe(PAID)
    expect(proved).toEqual(['ragequit'])
    expect(accounts.sent).toEqual([owner])
  })

  it('is offered from home only for what is not approved', async () => {
    const { app, pay } = await opened()
    await pay(30n * USDC, true)
    await app.openReturn()
    expect(app.state.screen).toMatchObject({ name: 'return', notes: [{ note: { value: PAID } }] })
    await app.home()
    const other = await opened()
    await other.pay(5n * USDC)
    await other.app.openReturn()
    expect(other.app.state.screen).toMatchObject({ notes: { length: 2 } })
  })

  it('does nothing without a payment to take back, or for one that was not offered', async () => {
    const { app, approvals, vault, first, proved } = await opened()
    await app.returnInPublic(1n)
    expect(app.state.screen.name).toBe('home')
    await app.openReturn()
    await app.returnInPublic(first() + 1n)
    expect(app.state.screen.name).toBe('return')
    await app.home()
    const deposit = (await vault.history()).log.find((e) => e.kind === 'deposit')!
    await approvals.review(deposit.tx)
    await app.check()
    await app.openReturn()
    expect(app.state.screen.name).toBe('home')
    expect(proved).toEqual([])
  })

  it('leaves the other payments for a private withdrawal', async () => {
    const { app, vault, owner, first, pay } = await opened()
    await app.openReturn()
    await app.returnInPublic(first())
    await pay(20n * USDC, true)
    await app.home()
    app.openWithdraw()
    // The sender of the private withdrawal is another one, and it still works.
    await app.withdraw({ amount: '15', destination: formatAddress(SHOP) })
    expect(app.state.screen).toMatchObject({ name: 'done', inPublic: false })
    expect([vault.paidTo(SHOP), vault.paidTo(owner)]).toEqual([15n * USDC, PAID])
    expect(app.state.wallet.balance).toBe(5n * USDC)
  })
})

describe('when the private withdrawal cannot go on', () => {
  it('is offered when nothing is on its way, and only then', () => {
    const at = (problem: Problem, inPublic = false) =>
      canReturnInstead({ name: 'stopped', problem, sent: 0n, amount: 1n, inPublic })
    for (const problem of ['expired', 'changed', 'download', 'file', 'sender', 'failed'] as const) {
      expect([problem, at(problem), at(problem, true)]).toEqual([problem, true, false])
    }
    for (const problem of ['unknown', 'offline', 'spent'] as const) expect(at(problem)).toBe(false)
  })

  it('is offered for approved money too', async () => {
    const { app, vault, owner, pay, first, accounts, relay } = await opened()
    relay.down = true
    await pay(20n * USDC, true)
    app.openWithdraw()
    await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'sender' })
    await app.openReturn()
    expect(app.state.screen).toMatchObject({ name: 'return', notes: { length: 2 } })
    await app.returnInPublic(first())
    expect(app.state.screen).toMatchObject({ name: 'done', inPublic: true })
    expect(vault.paidTo(owner)).toBeGreaterThan(0n)
    expect(accounts.sent).toHaveLength(1)
  })
})

it('takes back the change of a private withdrawal too', async () => {
  const { app, pay, vault, owner, relay } = await opened()
  await pay(20n * USDC, true)
  app.openWithdraw()
  await app.withdraw({ amount: '5', destination: formatAddress(SHOP) })
  await app.home()
  relay.down = true
  app.openWithdraw()
  await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
  await app.openReturn()
  const { screen } = app.state
  const change = screen.name === 'return' && screen.notes.find((n) => n.change)
  if (!change) throw new Error('no change')
  await app.returnInPublic(change.nullifier)
  expect([vault.paidTo(SHOP), vault.paidTo(owner)]).toEqual([5n * USDC, 15n * USDC])
  expect(app.state.wallet.balance).toBe(PAID)
})

describe('nobody pays or signs twice', () => {
  it('when the button is tapped twice', async () => {
    const { app, vault, owner, first, proved, accounts } = await opened()
    await app.openReturn()
    const note = first()
    await Promise.all([app.returnInPublic(note), app.returnInPublic(note), app.home()])
    expect(app.state.screen.name).toBe('done')
    expect(proved).toEqual(['ragequit'])
    expect(accounts.sent).toHaveLength(1)
    expect(vault.paidTo(owner)).toBe(PAID)
  })

  it('when only the answer is lost', async () => {
    const { app, vault, owner, first, accounts } = await opened()
    accounts.lose('answer')
    await app.openReturn()
    await app.returnInPublic(first())
    expect(app.state.screen).toMatchObject({ name: 'done', inPublic: true })
    expect(vault.paidTo(owner)).toBe(PAID)
    expect(accounts.sent).toHaveLength(1)
  })

  it('when the call is lost and goes out again', async () => {
    const { app, vault, owner, first, accounts, proved, calls } = await opened()
    accounts.lose('call')
    await app.openReturn()
    await app.returnInPublic(first())
    const unknown = { name: 'stopped', problem: 'unknown', sent: 0n, inPublic: true, mayLand: true }
    expect(app.state.screen).toMatchObject(unknown)
    await app.openReturn()
    expect(app.state.screen).toMatchObject(unknown)
    await Promise.all([app.retry(), app.retry()])
    expect(app.state.screen).toMatchObject({ name: 'done', inPublic: true })
    expect(vault.paidTo(owner)).toBe(PAID)
    expect(accounts.sent).toHaveLength(1)
    expect(proved).toEqual(['ragequit'])
    expect(calls[1]).toBe(calls[0])
  })

  it('when the person goes home with a call that may still land', async () => {
    const { app, vault, owner, first, pay, accounts } = await opened()
    await pay(20n * USDC, true)
    accounts.hold()
    await app.openReturn()
    await app.returnInPublic(first())
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'unknown' })
    // The node has both now, with the same number, so only one can cost gas.
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'unknown' })
    await app.home()
    const { wallet } = app.state
    expect(wallet).toMatchObject({ balance: PAID + 20n * USDC, available: 20n * USDC })
    expect(wallet.notes.map((n) => n.returning)).toEqual([true, false])
    // Waiting for an approval wouldn't help, so it says something else.
    app.openWithdraw()
    await app.withdraw({ amount: '50', destination: formatAddress(SHOP) })
    expect(app.state.screen).toMatchObject({ name: 'withdraw', problem: 'returning' })
    await app.home()
    // It can be tried again from there, and the first one lands meanwhile.
    await app.openReturn()
    const again = first()
    await accounts.release()
    await app.returnInPublic(again)
    // It was the first one that spent it, so this is good news.
    const done = { name: 'done', amount: PAID, destination: owner, inPublic: true }
    expect(app.state.screen).toEqual(done)
    await app.home()
    expect(app.state.screen.name).toBe('home')
    expect(app.state.wallet).toMatchObject({ balance: 20n * USDC, available: 20n * USDC })
    expect(vault.paidTo(owner)).toBe(PAID)
    expect(accounts.sent).toHaveLength(1)
  })

  it('says that it arrived when it lands after the person went home', async () => {
    const { app, vault, owner, first, pay, accounts } = await opened()
    accounts.hold()
    await app.openReturn()
    await app.returnInPublic(first())
    await app.home()
    await app.check()
    expect(app.state.screen).toEqual({ name: 'home' })
    await accounts.release()
    await app.check()
    const done = { name: 'done', amount: PAID, destination: owner, inPublic: true }
    expect(app.state.screen).toEqual(done)
    expect(vault.paidTo(owner)).toBe(PAID)
    // Once is enough, also after another payment and a return that is answered.
    await app.home()
    await app.check()
    expect(app.state.screen).toEqual({ name: 'home' })
    await pay(20n * USDC)
    await app.openReturn()
    await app.returnInPublic(first())
    expect(app.state.screen).toEqual({ ...done, amount: 20n * USDC })
    await app.home()
    await app.check()
    expect(app.state.screen).toEqual({ name: 'home' })
  })

  it('says it again if the chain dropped it and it lands anew', async () => {
    const { app, first, connected, skip } = await opened()
    const before = await connected.history()
    await app.openReturn()
    await app.returnInPublic(first())
    await app.home()
    expect(app.state.screen).toEqual({ name: 'home' })
    const real = connected.history.bind(connected)
    const after = await real()
    skip(60)
    // Another branch, whose last block is later than the one with the return.
    connected.history = async () => ({ ...before, asOf: after.asOf + 30n, time: after.time + 30n })
    await app.check()
    expect(app.state.wallet).toMatchObject({ balance: PAID, returned: [] })
    connected.history = real
    await app.check()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: PAID, inPublic: true })
  })

  it('says it also when a later try failed in a block, or a private withdrawal stopped', async () => {
    const { app, vault, owner, first, pay, accounts, relay, connected } = await opened()
    accounts.hold()
    await app.openReturn()
    await app.returnInPublic(first())
    await app.home()
    // The next try gets a number of its own, because the first one has landed. The node that
    // tried it was behind.
    connected.publicReturn = async () => {
      await accounts.release()
      connected.history = () => Promise.reject(new ConnectionError())
      throw new RevertedError('spent')
    }
    const read = connected.history
    await app.openReturn()
    await app.returnInPublic(first())
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'refused' })
    connected.history = read
    await app.home()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: PAID, inPublic: true })
    expect(vault.paidTo(owner)).toBe(PAID)

    delete (connected as Partial<typeof connected>).publicReturn
    await app.home()
    await pay(20n * USDC)
    accounts.hold()
    await app.openReturn()
    await app.returnInPublic(first())
    await app.home()
    await pay(30n * USDC, true)
    relay.down = true
    app.openWithdraw()
    await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'sender' })
    await accounts.release()
    await app.openReturn()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 20n * USDC, inPublic: true })
  })

  it('waits to say it until the person is home again', async () => {
    const { app, first, pay, accounts } = await opened()
    await pay(20n * USDC, true)
    accounts.hold()
    await app.openReturn()
    await app.returnInPublic(first())
    await app.home()
    app.openWithdraw()
    await accounts.release()
    await app.check()
    expect(app.state.screen.name).toBe('withdraw')
    await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
    expect(app.state.screen).toMatchObject({ name: 'done', amount: 20n * USDC, inPublic: false })
    await app.home()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: PAID, inPublic: true })
  })

  it('keeps a payment with an open return out of private withdrawals', async () => {
    const { app, pay, relay, accounts, vault } = await opened()
    await pay(20n * USDC, true)
    relay.down = true
    app.openWithdraw()
    await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
    await app.openReturn()
    const { screen } = app.state
    const approved = screen.name === 'return' && screen.notes.find((n) => n.approved)
    if (!approved) throw new Error('not offered')
    accounts.lose('call')
    await app.returnInPublic(approved.nullifier)
    await app.home()
    expect(app.state.wallet.available).toBe(0n)
    relay.down = false
    app.openWithdraw()
    expect(app.state.screen.name).toBe('home')
    expect(vault.paidTo(SHOP)).toBe(0n)
  })

  it('takes two payments back, one after the other', async () => {
    const { app, vault, owner, first, pay, accounts } = await opened()
    await pay(5n * USDC)
    await app.openReturn()
    await app.returnInPublic(first())
    const one = vault.paidTo(owner)
    await app.home()
    await app.openReturn()
    await app.returnInPublic(first())
    expect(app.state.screen).toMatchObject({ name: 'done', amount: PAID + 5n * USDC - one })
    expect(vault.paidTo(owner)).toBe(PAID + 5n * USDC)
    expect(accounts.sent).toHaveLength(2)
  })

  it('when its time runs out, because the first call may still land', async () => {
    const { app, vault, first, accounts, owner, pay, skip, calls } = await opened()
    accounts.lose('call')
    await app.openReturn()
    await app.returnInPublic(first())
    skip(4000)
    await pay(USDC) // the chain goes on, so its last block is after the deadline
    deviceClock()
    accounts.lose('call')
    await app.retry()
    // It never says that the first one can't land any more.
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'unknown', sent: 0n })
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done', amount: PAID })
    expect(vault.paidTo(owner)).toBe(PAID)
    expect(accounts.sent).toHaveLength(1)
    expect(calls.at(-1)!.terms.deadline).toBeGreaterThan(calls[0].terms.deadline)
  })
})

describe('the line about ETH', () => {
  const shown = async (prepare: (all: Awaited<ReturnType<typeof opened>>) => void) => {
    const all = await opened({ gas: false })
    prepare(all)
    await all.app.openReturn()
    const { screen } = all.app.state
    return screen.name === 'return' && !screen.funded
  }

  it('goes away only when the address is known to have some', async () => {
    expect(await shown(() => {})).toBe(true)
    expect(await shown(({ accounts, owner }) => accounts.fund(owner, 1n))).toBe(false)
  })

  it('stays when the balance cannot be read', async () => {
    const failed = ({ accounts, owner }: Awaited<ReturnType<typeof opened>>) => {
      accounts.fund(owner)
      accounts.fail('eth_getBalance')
    }
    expect(await shown(failed)).toBe(true)
  })

  it('does not bring the screen back once the person left it', async () => {
    const { app } = await opened()
    const opening = app.openReturn()
    expect(app.state.screen).toMatchObject({ name: 'return' })
    expect(app.state.screen).not.toHaveProperty('funded')
    await Promise.all([opening, app.home()])
    expect(app.state.screen.name).toBe('home')
    expect(app.state.screen).not.toHaveProperty('funded')
  })

  it('is not decided by a balance that was read for an earlier screen', async () => {
    const answers: ((wei: bigint) => void)[] = []
    const { app } = await opened({ ether: () => new Promise((done) => answers.push(done)) })
    const [early] = [app.openReturn()]
    await app.home()
    const late = app.openReturn()
    answers[1](0n)
    await late
    answers[0](1n)
    await early
    expect(app.state.screen).toMatchObject({ name: 'return' })
    expect(app.state.screen).not.toHaveProperty('funded')
  })
})

describe('what stops it', () => {
  it('says the last reason, also after a call was lost, and lets the person leave', async () => {
    const { app, first, accounts, owner } = await opened()
    accounts.lose('call')
    await app.openReturn()
    await app.returnInPublic(first())
    accounts.fund(owner, 1n)
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'no gas' })
    await app.home()
    expect(app.state.screen.name).toBe('home')
    // The first one may still land, so the payment stays out of private withdrawals.
    expect(app.state.wallet.notes.map((n) => n.returning)).toEqual([true])
  })

  it('does not blame a service, or the person, for a node that fails', async () => {
    const { app, first, accounts, owner, vault } = await opened()
    for (const method of ['eth_gasPrice', 'eth_getBalance', 'eth_estimateGas']) {
      await app.openReturn()
      accounts.fail(method)
      await app.returnInPublic(first())
      expect(app.state.screen).toEqual({
        ...{ name: 'stopped', problem: 'offline', sent: 0n, amount: PAID, inPublic: true },
      })
      await app.home()
      expect(app.state.wallet.notes[0].returning).toBe(false)
    }
    // A price that would take more than 0.005 ETH isn't paid.
    accounts.price(10n ** 10n)
    await app.openReturn()
    await app.returnInPublic(first())
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'high price' })
    expect([accounts.sent, vault.paidTo(owner)]).toEqual([[], 0n])
  })

  it('lets go of the payment when the transaction fails in a block', async () => {
    const { app, first, accounts, vault, owner } = await opened()
    accounts.failNext()
    await app.openReturn()
    await app.returnInPublic(first())
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'refused' })
    expect(app.state.screen).not.toHaveProperty('mayLand')
    await app.home()
    expect(app.state.wallet.notes[0].returning).toBe(false)
    await app.openReturn()
    await app.returnInPublic(first())
    expect(vault.paidTo(owner)).toBe(PAID)
  })

  it('is tried first, so that a refused one costs nothing', async () => {
    const { app, first, accounts, connected, calls } = await opened()
    accounts.lose('call')
    await app.openReturn()
    await app.returnInPublic(first())
    const [call] = calls
    const asked = accounts.asked.length
    const late = { ...call, terms: { ...call.terms, deadline: 1n } }
    const sign = () => {
      throw new Error('signed')
    }
    expect(await refusal(connected.publicReturn(late, sign))).toBe('deadline')
    expect(accounts.asked.slice(asked)).toEqual(['eth_call'])
  })

  it('says so when the address has nothing to pay the network with', async () => {
    const { app, vault, owner, first, accounts } = await opened({ gas: false })
    for (const balance of [0n, 1n]) {
      accounts.fund(owner, balance)
      await app.openReturn()
      await app.returnInPublic(first())
      const problem = { name: 'stopped', problem: 'no gas', sent: 0n, inPublic: true }
      expect(app.state.screen).toMatchObject(problem)
      await app.home()
    }
    accounts.fund(owner)
    await app.openReturn()
    await app.returnInPublic(first())
    expect(vault.paidTo(owner)).toBe(PAID)
  })

  it('counts what Base charges on top of the gas', async () => {
    const { app, vault, owner, first, accounts } = await opened()
    const gas = 600_000n * (2n * 1_000_000_000n + 1n)
    const [l1, operator] = [4_000_000n, 7_000_000n]
    accounts.charge(l1, operator)
    const enough = gas + (l1 * 5n) / 4n + operator
    accounts.fund(owner, enough - 1n)
    await app.openReturn()
    await app.returnInPublic(first())
    expect(app.state.screen).toMatchObject({ name: 'stopped', problem: 'no gas' })
    expect(accounts.asked).not.toContain('eth_sendRawTransaction')
    accounts.fund(owner, enough)
    await app.retry()
    expect(app.state.screen).toMatchObject({ name: 'done', inPublic: true })
    expect(vault.paidTo(owner)).toBe(PAID)
  })

  it('refuses an altered proof, altered terms and anyone else, before anything is sent', async () => {
    const { app, first, accounts, calls, vault, owner } = await opened()
    accounts.lose('call')
    await app.openReturn()
    await app.returnInPublic(first())
    const [call] = calls
    const encoded = galeonVault.encodePublicReturn(call)
    expect(await accounts.refused(owner, VAULT.vault, encoded)).toBeUndefined()
    const reason = async (data: string, from = owner) =>
      galeonVault.reason((await accounts.refused(from, VAULT.vault, data))!)
    expect(await reason(encoded, SHOP)).toBe('CallerNotOwner')
    const { args } = callOf(encoded)
    const terms = args.terms as Record<string, unknown>
    const changed = (change: object) =>
      encodeCall('publicReturn', { ...args, terms: { ...terms, ...change } })
    expect(await reason(changed({ value: call.terms.value + 1n }))).toBe('InvalidProof')
    expect(await reason(changed({ label: 1n }))).toBe('InvalidProof')
    expect(await reason(changed({ commitment: 1n }))).toBe('CommitmentNotIssued')
    expect(await reason(changed({ keystoreRoot: 1n }))).toBe('old root')
    expect(await reason(changed({ deadline: 1n }))).toBe('deadline')
    // Whoever changes the owner gets nothing either.
    expect(await reason(changed({ owner: formatAddress(SHOP) }), SHOP)).toBe('InvalidProof')
    const proof = args.proof as string
    const last = proof.endsWith('1') ? '2' : '1'
    const bent = encodeCall('publicReturn', { ...args, proof: proof.slice(0, -1) + last })
    expect(await reason(bent)).toBe('InvalidProof')
    expect(await refusal(vault.publicReturn({ ...call, proof: altered(call.proof, 4) }))).toBe(
      'public signals'
    )
    expect(vault.paidTo(owner)).toBe(0n)
  })
})

it('takes a whole note and nothing less', async () => {
  const { wallet, organisation } = await world()
  const session = await wallet()
  await organisation.pay(session.owner, PAID)
  const [{ nullifier }] = (await session.view()).notes
  const part = Withdrawal.publicReturn(session, { nullifier, amount: PAID - 1n })
  expect(await refusal(part.run(() => {}))).toBe('amount')
})

describe('on a bad network', () => {
  const ONE = 40n * USDC
  for (const fate of ['silent', 'late', 'lost', 'unsent'] as const) {
    it(`pays once when a call is ${fate}`, async () => {
      const vault = new UnrulyVault()
      const session = await WalletSession.create(vault, prover, newPhrase())
      await vault.fund(session.owner, ONE)
      const [{ nullifier }] = (await session.view()).notes
      const run = Withdrawal.publicReturn(session, { nullifier, amount: ONE })
      const fates = [fate, fate]
      vault.luck = { ...CALM, fate: () => fates.shift() ?? 'lands' }
      let sent = 0n
      for (let i = 0; i < 6 && !sent; i++) {
        await run
          .run(() => {})
          .catch((err: unknown) => {
            // It never says that nothing was sent about a call that can still land.
            if (fate !== 'unsent') expect(neverSent(err)).toBe(false)
          })
        sent = run.sent
      }
      expect(sent).toBe(ONE)
      await vault.settle()
      expect(vault.payouts).toMatchObject([{ destination: session.owner, amount: ONE }])
    })
  }
})

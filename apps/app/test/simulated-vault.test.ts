// SPDX-License-Identifier: GPL-3.0-or-later
import {
  MODULUS,
  type Proof,
  commitment,
  depositContext,
  deriveKeys,
  noteIds,
  planOutputs,
  scan,
  seal,
  signRegistration,
  transactInputs,
  withdrawContext,
} from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { ApprovalService, Organisation } from '../scripts/lib/organisation.js'
import { SimulatedVault } from './double/simulated-vault.js'
import {
  type DepositCall,
  type SignKeys,
  type WithdrawCall,
  withdrawTerms,
} from '../src/vault/vault.js'
import { groth16Verifier } from './double/verifier.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import {
  VAULT,
  PAYER,
  SHOP,
  USDC,
  altered,
  deviceClock,
  prover,
  refusal,
  verify,
  world,
} from './setup.js'

async function readyToWithdraw() {
  const all = await world()
  const ana = await all.wallet()
  await all.pay(ana.owner, 75n * USDC)
  const [part] = await ana.plan(30n * USDC)
  const { call } = await ana.prove(part, SHOP)
  return { ...all, ana, call }
}

/** The same bytes with the last bit changed. */
const flipped = (hex: string): string =>
  hex.slice(0, -1) + (parseInt(hex.slice(-1), 16) ^ 1).toString(16)

/** The same points claiming another public signal. */
const claiming = (proof: Proof, at: number, value: bigint): Proof =>
  altered(proof, at, value - BigInt(proof.publicSignals[at]))

/** A true proof that spends the first note of `phrase` against the vault as it is now. */
async function spendAgain(vault: SimulatedVault, phrase: string, amount: bigint) {
  const keys = await deriveKeys(phrase, VAULT, { language: 'spanish' })
  const { log, time } = await vault.history()
  const [note] = (await scan(keys, log)).notes
  const [change] = planOutputs(keys, note, [{ owner: keys.owner, value: note.value - amount }])
  const { pub } = keys.registration
  const to = { role: 'transfer', slot: 0, commitment: commitment(change), pub } as const
  const deadline = time + 100n
  const call = { destination: SHOP, amount, deadline, envelope: await seal(VAULT, change, to) }
  const request = transactInputs(
    keys,
    log,
    note,
    change,
    withdrawContext(VAULT, withdrawTerms(call))
  )
  const proof = await prover.prove(request.circuit, request.input)
  expect(await verify('transact_1x1', proof)).toBe(true)
  expect(proof.publicSignals[0]).toBe(String(noteIds(keys, note).nullifier))
  return { ...call, proof } satisfies WithdrawCall
}

describe('withdrawals', () => {
  it('refuses a new, valid proof of money already spent', async () => {
    const { vault, pay } = await world()
    const phrase = newPhrase()
    const ana = await WalletSession.create(vault, prover, phrase)
    await pay(ana.owner, 75n * USDC)
    const [part] = await ana.plan(30n * USDC)
    await ana.send(await ana.prove(part, SHOP))
    const again = await spendAgain(vault, phrase, 10n * USDC)
    expect(await refusal(vault.withdraw(again))).toBe('spent')
    expect(vault.paidTo(SHOP)).toBe(30n * USDC)
  })

  it('refuses a changed destination, amount, proof or envelope, and keeps the money', async () => {
    const { vault, call } = await readyToWithdraw()
    const [a, b, c] = (call.proof.proof as { pi_a: string[] }).pi_a
    const points = { ...(call.proof.proof as object), pi_a: [b, a, c] }
    const headless = { ...call, envelope: call.envelope.slice(2) }
    const contextOf = (c: WithdrawCall) => withdrawContext(VAULT, withdrawTerms(c))
    const context = contextOf(headless)
    // More money, with everything else true about it but the proof.
    const more = { ...call, amount: 31n * USDC }
    const cases = [
      [{ ...call, destination: SHOP + 1n }, 'public signals'],
      [{ ...call, amount: 31n * USDC }, 'public signals'],
      [{ ...call, amount: 0n }, 'amount'],
      [{ ...call, deadline: call.deadline + 1n }, 'public signals'],
      [{ ...call, deadline: 1_800_000_000n }, 'deadline'],
      [{ ...call, envelope: flipped(call.envelope) }, 'public signals'],
      [{ ...call, proof: altered(call.proof, 0) }, 'proof'],
      [{ ...call, proof: altered(call.proof, 0, MODULUS) }, 'proof'],
      [{ ...call, proof: altered(call.proof, 1) }, 'proof'],
      [{ ...call, proof: altered(call.proof, 2) }, 'old root'],
      [{ ...call, proof: altered(call.proof, 3) }, 'old root'],
      [{ ...call, proof: altered(call.proof, 4) }, 'old root'],
      [{ ...call, proof: altered(call.proof, 5) }, 'public signals'],
      [{ ...more, proof: claiming(call.proof, 7, contextOf(more)) }, 'public signals'],
      [{ ...call, proof: altered(call.proof, 6) }, 'public signals'],
      [{ ...call, proof: altered(call.proof, 7) }, 'public signals'],
      [{ ...headless, proof: claiming(call.proof, 7, context) }, 'envelope version'],
      [{ ...call, proof: { ...call.proof, proof: points } }, 'proof'],
      [{ ...call, proof: { ...call.proof, publicSignals: ['x'] } }, 'proof'],
    ] as const
    for (const [changed, reason] of cases) {
      expect(await refusal(vault.withdraw(changed))).toBe(reason)
    }
    expect(vault.paidTo(SHOP)).toBe(0n)
    expect(vault.paidTo(SHOP + 1n)).toBe(0n)
    await vault.withdraw(call)
    expect(vault.paidTo(SHOP)).toBe(30n * USDC)
  })

  it('pays one of two identical calls sent together', async () => {
    const { vault, call } = await readyToWithdraw()
    const results = await Promise.allSettled([vault.withdraw(call), vault.withdraw(call)])
    expect(results).toMatchObject([
      { status: 'fulfilled' },
      { status: 'rejected', reason: { reason: 'spent' } },
    ])
    expect(vault.paidTo(SHOP)).toBe(30n * USDC)
  })

  it('refuses a proof made before the vault changed', async () => {
    const { vault, ana, pay, call } = await readyToWithdraw()
    await pay(ana.owner, USDC)
    expect(await refusal(vault.withdraw(call))).toBe('old root')
  })
})

describe('a proof check that outlasts the deadline', () => {
  /** A vault whose next proof check waits for `release`, after the real check passed. */
  async function slow() {
    let clock = 1_800_000_000
    let held: Promise<void> | undefined
    const checked = vi.fn()
    const slowly: typeof verify = async (...args) => {
      const valid = await verify(...args)
      if (held) checked(valid)
      await held
      return valid
    }
    const vault = new SimulatedVault({ identity: VAULT, verify: slowly, now: () => clock })
    const approvals = await ApprovalService.start(vault, (leaf) => vault.approve(leaf), [PAYER])
    const organisation = new Organisation(vault, prover, approvals, PAYER)
    const ana = await WalletSession.create(vault, prover, newPhrase())
    const hold = () => {
      let release = () => {}
      held = new Promise((done) => (release = done))
      return release
    }
    const wait = (seconds: number) => void (clock += seconds)
    const started = () => vi.waitFor(() => expect(checked).toHaveBeenCalledWith(true), 20_000)
    return { vault, approvals, organisation, ana, hold, wait, started }
  }

  it('pays nothing once the wallet says that it expired', async () => {
    const { vault, approvals, organisation, ana, hold, wait, started } = await slow()
    await approvals.review(await organisation.pay(ana.owner, 75n * USDC))
    const [part] = await ana.plan('all')
    const prepared = await ana.prove(part, SHOP)
    const release = hold()
    const sent = refusal(vault.withdraw(prepared.call))
    await started()
    wait(Number(prepared.call.deadline - (await vault.history()).time))
    deviceClock()
    expect(await ana.outcome(prepared)).toBe('expired')
    vi.useRealTimers()
    release()
    expect(await sent).toBe('deadline')
    expect(vault.paidTo(SHOP)).toBe(0n)
    expect((await ana.view()).balance).toBe(75n * USDC)
  })

  it('takes no deposit', async () => {
    const { vault, organisation, ana, hold, wait, started } = await slow()
    const release = hold()
    const paid = refusal(organisation.pay(ana.owner, 75n * USDC))
    await started()
    wait(86_400)
    release()
    expect(await paid).toBe('deadline')
    expect((await vault.history()).log.some((e) => e.kind === 'deposit')).toBe(false)
  })
})

describe('deposits', () => {
  it('refuses a changed payer, value, envelope or proof, and the same deposit twice', async () => {
    const { vault, organisation, wallet } = await world()
    const ana = await wallet()
    const calls: DepositCall[] = []
    const real = vault.deposit.bind(vault)
    vi.spyOn(vault, 'deposit').mockImplementation((call) => {
      calls.push(call)
      return real(call)
    })
    await organisation.pay(ana.owner, USDC)
    const [call] = calls
    expect(await refusal(real(call))).toBe('commitment')
    expect(await refusal(real({ ...call, fee: 1n }))).toBe('fee')
    expect(await refusal(real({ ...call, deadline: 1n }))).toBe('deadline')
    expect(await refusal(real({ ...call, funder: PAYER + 1n }))).toBe('public signals')
    expect(await refusal(real({ ...call, value: 2n * USDC }))).toBe('public signals')
    const { envelope, aspEnvelope } = call
    expect(await refusal(real({ ...call, envelope: aspEnvelope }))).toBe('public signals')
    expect(await refusal(real({ ...call, aspEnvelope: envelope }))).toBe('public signals')

    // A new commitment and matching signals, so that only the check in question can refuse.
    const cm = call.commitment + 1n
    const other = altered(call.proof, 0)
    const renamed = { ...call, commitment: cm }
    const invented = claiming(other, 3, depositContext(VAULT, renamed).context)
    expect(await refusal(real({ ...renamed, proof: invented }))).toBe('proof')
    const none = { ...call, commitment: cm, value: 0n }
    const free = claiming(claiming(other, 2, 0n), 3, depositContext(VAULT, none).context)
    expect(await refusal(real({ ...none, proof: free }))).toBe('amount')
    for (const change of [{ envelope: envelope.slice(2) }, { aspEnvelope: aspEnvelope.slice(2) }]) {
      const headless = { ...call, commitment: cm, ...change }
      const proof = claiming(other, 3, depositContext(VAULT, headless).context)
      expect(await refusal(real({ ...headless, proof }))).toBe('envelope version')
    }
  })

  it('leaves money from an unlisted payer unapproved', async () => {
    const { vault, approvals, wallet } = await world()
    const ana = await wallet()
    const stranger = new Organisation(vault, prover, approvals, PAYER + 1n)
    const tx = await stranger.pay(ana.owner, USDC)
    expect(await approvals.review(tx)).toBe(false)
    expect(await approvals.review((await vault.history()).log[0].tx)).toBe(false)
    expect(await ana.view()).toMatchObject({ balance: USDC, available: 0n })
  })
})

describe('the vault', () => {
  it('registers an owner once, with the owner signature', async () => {
    const { vault } = await world()
    const phrase = newPhrase()
    const { owner } = await deriveKeys(phrase, VAULT)
    const sign: SignKeys = (terms) => signRegistration(phrase, VAULT, terms)
    const other: SignKeys = (terms) => signRegistration(newPhrase(), VAULT, terms)
    const mixed: SignKeys = async (terms) => ({
      ...(await sign(terms)),
      signature: (await other(terms)).signature,
    })
    expect(await refusal(vault.register(owner, other))).toBe('owner')
    expect(await refusal(vault.register(owner, mixed))).toBe('signature')
    await vault.register(owner, sign)
    expect(await refusal(vault.register(owner, sign))).toBe('registered')
  })

  it('uses the device clock unless told otherwise', async () => {
    const vault = new SimulatedVault({ identity: VAULT, verify })
    await vault.approve(1n)
    const [event] = (await vault.history()).log
    expect(Math.abs(Number(event.time) - Date.now() / 1000)).toBeLessThan(5)
  })

  it('trusts no proof without its verification key', async () => {
    const { call } = await readyToWithdraw()
    expect(await groth16Verifier({})('transact_1x1', call.proof)).toBe(false)
    expect(await verify('transact_1x1', { ...call.proof, proof: {} })).toBe(false)
    expect(await verify('transact_1x1', call.proof)).toBe(true)
  })
})

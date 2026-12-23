// SPDX-License-Identifier: GPL-3.0-or-later
import { H, MODULUS } from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { Organisation } from '../src/demo/organisation.js'
import { SimulatedVault } from '../src/vault/simulated-vault.js'
import type { DepositCall } from '../src/vault/vault.js'
import { groth16Verifier } from '../src/vault/verifier.js'
import { CONFIG, PAYER, SHOP, USDC, altered, prover, refusal, verify, world } from './setup.js'

async function readyToWithdraw() {
  const all = await world()
  const ana = await all.wallet()
  await all.pay(ana.owner, 75n * USDC)
  const [part] = await ana.plan(30n * USDC)
  const { call } = await ana.prove(part, SHOP)
  return { ...all, ana, call }
}

describe('withdrawals', () => {
  it('refuses a changed destination, amount, proof or envelope, and keeps the money', async () => {
    const { vault, call } = await readyToWithdraw()
    const [a, b, c] = (call.proof.proof as { pi_a: string[] }).pi_a
    const points = { ...(call.proof.proof as object), pi_a: [b, a, c] }
    const cases = [
      [{ ...call, destination: SHOP + 1n }, 'public signals'],
      [{ ...call, amount: 31n * USDC }, 'public signals'],
      [{ ...call, amount: 0n }, 'amount'],
      [{ ...call, envelope: call.envelope.slice(0, -2) + '00' }, 'public signals'],
      [{ ...call, proof: altered(call.proof, 0) }, 'proof'],
      [{ ...call, proof: altered(call.proof, 0, MODULUS) }, 'proof'],
      [{ ...call, proof: altered(call.proof, 1) }, 'proof'],
      [{ ...call, proof: altered(call.proof, 2) }, 'old root'],
      [{ ...call, proof: altered(call.proof, 7) }, 'public signals'],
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
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(vault.paidTo(SHOP)).toBe(30n * USDC)
  })

  it('refuses a proof made before the vault changed', async () => {
    const { vault, ana, pay, call } = await readyToWithdraw()
    await pay(ana.owner, USDC)
    expect(await refusal(vault.withdraw(call))).toBe('old root')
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
    expect(await refusal(real({ ...call, funder: PAYER + 1n }))).toBe('public signals')
    expect(await refusal(real({ ...call, value: 2n * USDC }))).toBe('public signals')
    const { envelope, aspEnvelope } = call
    expect(await refusal(real({ ...call, envelope: aspEnvelope }))).toBe('public signals')
    expect(await refusal(real({ ...call, aspEnvelope: envelope }))).toBe('public signals')
    expect(await refusal(real({ ...call, proof: altered(call.proof, 0) }))).toBe('proof')
  })

  it('leaves money from an unlisted payer unapproved', async () => {
    const { vault, approvals, wallet } = await world()
    const ana = await wallet()
    const stranger = new Organisation(vault, prover, approvals, PAYER + 1n)
    const height = await stranger.pay(ana.owner, USDC)
    expect(await approvals.review(height)).toBe(false)
    expect(await approvals.review(1)).toBe(false)
    expect(await ana.view()).toMatchObject({ balance: USDC, available: 0n })
  })
})

describe('the vault', () => {
  it('registers an owner once', async () => {
    const { vault } = await world()
    const keys = { owner: 7n, auth: 1n, nkh: H(1n), pub: 'ab'.repeat(32) }
    await vault.register(keys)
    expect(await refusal(vault.register(keys))).toBe('registered')
  })

  it('uses the device clock unless told otherwise', async () => {
    const vault = new SimulatedVault({ config: CONFIG, verify })
    const { height } = await vault.approve(1n)
    const [event] = await vault.read(height, height)
    expect(Math.abs(Number(event.time) - Date.now() / 1000)).toBeLessThan(5)
  })

  it('trusts no proof without its verification key', async () => {
    const { call } = await readyToWithdraw()
    expect(await groth16Verifier({})('transact_1x1', call.proof)).toBe(false)
    expect(await verify('transact_1x1', { ...call.proof, proof: {} })).toBe(false)
    expect(await verify('transact_1x1', call.proof)).toBe(true)
  })
})

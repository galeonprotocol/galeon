// SPDX-License-Identifier: GPL-3.0-or-later
// Real circuits, keys and proofs. They need the download of packages/circuits.
import { vi } from 'vitest'
import { type Proof, type Prover, type VaultIdentity, WalletError } from '@galeon/wallet-core'
import { verificationKey } from '../scripts/lib/keys.js'
import { nodeProver as prover } from '../scripts/lib/prover.js'
import { overConnection } from './double/connection.js'
import { ApprovalService, Organisation } from '../scripts/lib/organisation.js'
import { SimulatedVault } from './double/simulated-vault.js'
import { ConnectionError, type Vault } from '../src/vault/vault.js'
import { groth16Verifier } from './double/verifier.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'

export { prover }

export const VAULT: VaultIdentity = {
  chain: 31337n,
  vault: 101n,
  token: 102n,
  version: 1n,
  configId: 'c0'.repeat(32),
}
export const USDC = 1_000_000n
export const PAYER = 0xa11cen
export const SHOP = 0x5409n

export const verify = groth16Verifier({
  deposit: verificationKey('deposit'),
  transact_1x1: verificationKey('transact_1x1'),
})

export async function world() {
  let clock = 1_800_000_000
  const vault = new SimulatedVault({ identity: VAULT, verify, now: () => clock++ })
  const approvals = await ApprovalService.start(vault, (leaf) => vault.approve(leaf), [PAYER])
  const organisation = new Organisation(vault, prover, approvals, PAYER)
  const wallet = (through: Vault = vault) => WalletSession.create(through, prover, newPhrase())
  /** Pays and approves. */
  const pay = async (owner: bigint, value: bigint) => {
    const tx = await organisation.pay(owner, value)
    await approvals.review(tx)
    return tx
  }
  return { vault, approvals, organisation, wallet, pay }
}

export type World = Awaited<ReturnType<typeof world>>

/**
 * A connection to `vault` that a test can cut. `cutAfter('withdraw')` lets the next withdrawal
 * reach the vault and loses the answer; `cutBefore` loses the call on its way there.
 */
export function line(vault: SimulatedVault) {
  let online = true
  let cut: 'before' | 'after' | 'answer' | undefined
  const far: Vault = {
    identity: vault.identity,
    history: () => vault.history(),
    register: (owner, sign) => vault.register(owner, sign),
    viewingKey: (owner) => vault.viewingKey(owner),
    async withdraw(call) {
      if (cut === 'before' || cut === 'after') online = false
      if (cut === 'before') throw new Error('never arrived')
      const receipt = await vault.withdraw(call)
      if (cut === 'answer') throw new ConnectionError()
      return receipt
    },
  }
  return {
    vault: overConnection(far, () => online),
    cutBefore: () => void (cut = 'before'),
    cutAfter: () => void (cut = 'after'),
    /** Loses only the answer: the connection is back before anyone looks. */
    loseAnswer: () => void (cut = 'answer'),
    offline: () => void (online = false),
    restore: () => {
      online = true
      cut = undefined
    },
  }
}

/** Counts the withdrawals proved, and can run something while the next one is being made. */
export function watched() {
  let during: (() => Promise<unknown>) | undefined
  const seen = { proofs: 0 }
  const watching: Prover = {
    async prove(circuit, input) {
      const proof = await prover.prove(circuit, input)
      if (circuit !== 'transact_1x1') return proof
      seen.proofs++
      await during?.()
      return proof
    },
  }
  return { prover: watching, seen, meanwhile: (run?: typeof during) => void (during = run) }
}

/** Changes one public signal of a proof. */
export function altered(proof: Proof, at: number, by = 1n): Proof {
  const publicSignals = proof.publicSignals.map((x, i) => (i === at ? String(BigInt(x) + by) : x))
  return { ...proof, publicSignals }
}

/** The reason `run` was refused with. Fails if it was accepted. */
export async function refusal(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (err) {
    if (err instanceof WalletError) return err.reason
    throw err
  }
  throw new Error('accepted')
}

/** The device's clock, in seconds. It stands still, a year after the vaults of these tests. */
export const deviceClock = (seconds = 1_831_536_000): void => void vi.setSystemTime(seconds * 1000)

// SPDX-License-Identifier: GPL-3.0-or-later
// Real circuits, keys and proofs. Run `pnpm --filter @galeon/app circuits` first.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { type Proof, type Prover, type VaultConfig, WalletError } from '@galeon/wallet-core'
import { groth16 } from 'snarkjs'
import { overConnection } from '../src/demo/connection.js'
import { ApprovalService, Organisation } from '../src/demo/organisation.js'
import { SimulatedVault } from '../src/vault/simulated-vault.js'
import type { Vault } from '../src/vault/vault.js'
import { groth16Verifier } from '../src/vault/verifier.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'

const path = (name: string) => fileURLToPath(new URL(`../public/circuits/${name}`, import.meta.url))
const manifest = JSON.parse(readFileSync(path('manifest.json'), 'utf8'))

export const CONFIG: VaultConfig = { chain: 31337n, vault: 101n, token: 102n, version: 1n }
export const USDC = 1_000_000n
export const PAYER = 0xa11cen
export const SHOP = 0x5409n

export const verify = groth16Verifier({
  deposit: manifest.deposit.vkey,
  transact_1x1: manifest.transact_1x1.vkey,
})
export const prover: Prover = {
  prove: (circuit, input) =>
    groth16.fullProve(input, path(`${circuit}.wasm`), path(`${circuit}.zkey`)),
}

export async function world() {
  let clock = 1_800_000_000
  const vault = new SimulatedVault({ config: CONFIG, verify, now: () => clock++ })
  const approvals = await ApprovalService.start(vault, [PAYER])
  const organisation = new Organisation(vault, prover, approvals, PAYER)
  const wallet = (through: Vault = vault) => WalletSession.create(through, prover, newPhrase())
  /** Pays and approves. */
  const pay = async (owner: bigint, value: bigint) => {
    const height = await organisation.pay(owner, value)
    await approvals.review(height)
    return height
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
  let cut: 'before' | 'after' | undefined
  const far: Vault = {
    config: vault.config,
    read: (from, to) => vault.read(from, to),
    tip: () => vault.tip(),
    register: (keys) => vault.register(keys),
    async withdraw(call) {
      if (cut) online = false
      if (cut === 'before') throw new Error('never arrived')
      return vault.withdraw(call)
    },
  }
  return {
    vault: overConnection(far, () => online),
    cutBefore: () => void (cut = 'before'),
    cutAfter: () => void (cut = 'after'),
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

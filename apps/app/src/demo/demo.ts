// SPDX-License-Identifier: GPL-3.0-or-later
// Puts the demo together: one simulated vault, one organisation and the browser prover.
import type { CircuitName, VaultConfig } from '@galeon/wallet-core'
import { type BrowserProver, type CircuitFiles, createProver } from '@galeon/prover'
import { SimulatedVault } from '../vault/simulated-vault.js'
import type { Vault } from '../vault/vault.js'
import { groth16Verifier } from '../vault/verifier.js'
import { overConnection } from './connection.js'
import { ApprovalService, Organisation } from './organisation.js'

/** What `scripts/circuits.mjs` writes: pinned files and verification keys. */
export type Manifest = Readonly<
  Record<Extract<CircuitName, 'deposit' | 'transact_1x1'>, CircuitFiles & { vkey: unknown }>
>

/** Not a real chain, vault or token. */
export const DEMO_CONFIG: VaultConfig = { chain: 31337n, vault: 101n, token: 102n, version: 1n }
const PAYER = 0xa11cen
/** How long the approval service takes, so that the wait can be seen. */
const APPROVAL_MS = 3000

export interface Demo {
  readonly vault: Vault
  readonly prover: BrowserProver
  /** Pays someone. Resolves when the payment is in the vault, still waiting for approval. */
  pay(owner: bigint, value: bigint): Promise<{ readonly approved: Promise<void> }>
}

export async function startDemo(manifest: Manifest, arkworksUrl: string): Promise<Demo> {
  const { deposit, transact_1x1 } = manifest
  const prover = createProver({ arkworksUrl, artifacts: { deposit, transact_1x1 } })
  const verify = groth16Verifier({ deposit: deposit.vkey, transact_1x1: transact_1x1.vkey })
  const vault = new SimulatedVault({ config: DEMO_CONFIG, verify })
  const approvals = await ApprovalService.start(vault, [PAYER])
  const organisation = new Organisation(vault, prover, approvals, PAYER)
  const review = async (height: number) => {
    await new Promise((done) => setTimeout(done, APPROVAL_MS))
    await approvals.review(height)
  }
  return {
    vault: overConnection(vault, () => navigator.onLine),
    prover,
    pay: async (owner, value) => ({ approved: review(await organisation.pay(owner, value)) }),
  }
}

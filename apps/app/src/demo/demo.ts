// SPDX-License-Identifier: GPL-3.0-or-later
// Puts the demo together: one simulated vault, one organisation and the browser prover.
import type { CircuitName, VaultIdentity } from '@galeon/wallet-core'
import { type BrowserProver, type CircuitFiles, createProver } from '@galeon/prover'
import type { Services } from '../app/app.js'
import { SimulatedVault } from '../vault/simulated-vault.js'
import { groth16Verifier } from '../vault/verifier.js'
import { overConnection } from './connection.js'
import { ApprovalService, Organisation } from './organisation.js'

/** What `scripts/circuits.mjs` writes: pinned files and verification keys. */
export type Manifest = Readonly<
  Record<Extract<CircuitName, 'deposit' | 'transact_1x1'>, CircuitFiles & { vkey: unknown }>
>

/** Not a real chain, vault or token. */
export const DEMO_VAULT: VaultIdentity = {
  chain: 31337n,
  vault: 101n,
  token: 102n,
  version: 1n,
  configId: '00'.repeat(32),
}
const PAYER = 0xa11cen
/** How long the approval service takes, so that the wait can be seen. */
const APPROVAL_MS = 3000

export interface Demo {
  readonly vault: Services['vault']
  readonly prover: BrowserProver
  readonly prepare: NonNullable<Services['prepare']>
  readonly pay: NonNullable<Services['pay']>
}

export async function startDemo(manifest: Manifest, arkworksUrl: string): Promise<Demo> {
  const { deposit, transact_1x1 } = manifest
  const prover = createProver({ arkworksUrl, artifacts: { deposit, transact_1x1 } })
  const verify = groth16Verifier({ deposit: deposit.vkey, transact_1x1: transact_1x1.vkey })
  const vault = new SimulatedVault({ identity: DEMO_VAULT, verify })
  const approvals = await ApprovalService.start(vault, (leaf) => vault.approve(leaf), [PAYER])
  const organisation = new Organisation(vault, prover, approvals, PAYER)
  const review = async (tx: string) => {
    await new Promise((done) => setTimeout(done, APPROVAL_MS))
    await approvals.review(tx)
  }
  return {
    vault: overConnection(vault, () => navigator.onLine),
    prover,
    prepare: () => prover.load('transact_1x1'),
    pay: async (owner, value) => ({ approved: review(await organisation.pay(owner, value)) }),
  }
}

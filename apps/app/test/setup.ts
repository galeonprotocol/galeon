// SPDX-License-Identifier: GPL-3.0-or-later
// Real circuits, keys and proofs. Run `pnpm --filter @galeon/app circuits` first.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { type Proof, type Prover, type VaultConfig, WalletError } from '@galeon/wallet-core'
import { groth16 } from 'snarkjs'
import { ApprovalService, Organisation } from '../src/demo/organisation.js'
import { SimulatedVault } from '../src/vault/simulated-vault.js'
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
  const wallet = () => WalletSession.create(vault, prover, newPhrase())
  /** Pays and approves. */
  const pay = async (owner: bigint, value: bigint) => {
    const height = await organisation.pay(owner, value)
    await approvals.review(height)
    return height
  }
  return { vault, approvals, organisation, wallet, pay }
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

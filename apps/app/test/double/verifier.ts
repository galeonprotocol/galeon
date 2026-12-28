// SPDX-License-Identifier: GPL-3.0-or-later
import type { CircuitName, Proof } from '@galeon/wallet-core'
import { groth16 } from 'snarkjs'

export type Verify = (circuit: CircuitName, proof: Proof) => Promise<boolean>

/** Checks proofs with snarkjs against each circuit's verification key. */
export function groth16Verifier(vkeys: Readonly<Partial<Record<CircuitName, unknown>>>): Verify {
  return async (circuit, { proof, publicSignals }) => {
    const vkey = vkeys[circuit]
    if (!vkey) return false
    try {
      return await groth16.verify(vkey, publicSignals, proof)
    } catch {
      return false // snarkjs throws on malformed points
    }
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Proving is behind this interface. No implementation here needs built keys.
import { check } from './errors.js'
import type { CircuitInput, CircuitName, CircuitRequest } from './circuits.js'

/** A proof in whatever format the proof system uses, with its public signals in decimal. */
export interface Proof {
  readonly proof: unknown
  readonly publicSignals: readonly string[]
}

export interface Prover {
  prove(circuit: CircuitName, input: CircuitInput): Promise<Proof>
}

/** Proves a request and rejects a proof whose public signals differ from the expected ones. */
export async function proveRequest(prover: Prover, req: CircuitRequest): Promise<Proof> {
  const result = await prover.prove(req.circuit, req.input)
  const got = result.publicSignals
  const ok =
    Array.isArray(got) &&
    got.length === req.publicSignals.length &&
    req.publicSignals.every((x, i) => got[i] === x.toString())
  check(ok, 'public signals')
  return result
}

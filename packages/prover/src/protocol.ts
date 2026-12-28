// SPDX-License-Identifier: GPL-3.0-or-later
// What the page and the proving worker say to each other.
import type { CircuitInput, CircuitName, Proof } from '@galeon/wallet-core'

/** A file and the hash it must have. A changed key or circuit can leak the witness. */
export interface PinnedFile {
  readonly url: string
  /** SHA-256 in lowercase hex. */
  readonly sha256: string
}

export interface CircuitFiles {
  /** The witness generator circom compiled. */
  readonly wasm: PinnedFile
  /** The Groth16 key snarkjs exported. */
  readonly zkey: PinnedFile
}

export type Artifacts = Readonly<Partial<Record<CircuitName, CircuitFiles>>>

/** `arkworks` needs an isolated page. `snarkjs` runs anywhere. */
export type EngineName = 'arkworks' | 'snarkjs'

/** A Groth16 proof the way snarkjs writes it. */
export interface Groth16Proof {
  readonly pi_a: readonly string[]
  readonly pi_b: readonly (readonly string[])[]
  readonly pi_c: readonly string[]
  readonly protocol: 'groth16'
  readonly curve: 'bls12381'
}

export interface Groth16Result extends Proof {
  readonly proof: Groth16Proof
}

export interface ProveMessage {
  readonly engine: EngineName
  /** Where `wasm/threads/prover.js` is served. */
  readonly arkworksUrl?: string
  readonly threads: number
  /** Longest wait for new data while a file downloads. */
  readonly stallMs: number
  readonly files: CircuitFiles
  readonly input: CircuitInput
}

/** `broken` means the engine failed, not the request, so the other engine may still work. */
export type ProveReply =
  /** A file is still arriving. */
  | { readonly loading: true }
  /** The files are here and proving starts. */
  | { readonly proving: true }
  | { readonly ok: true; readonly result: Groth16Result }
  | { readonly ok: false; readonly code: ProverErrorCode; readonly broken: boolean }

export type ProverErrorCode =
  | 'artifact download'
  | 'artifact hash'
  | 'circuit unavailable'
  | 'closed'
  | 'engine'
  | 'key'
  | 'proof rejected'
  | 'timeout'
  | 'witness'

/** Carries a fixed code only. Circuit errors can quote private inputs, so they stop here. */
export class ProverError extends Error {
  override readonly name = 'ProverError'
  constructor(
    readonly code: ProverErrorCode,
    readonly broken = false
  ) {
    super(code)
  }
}

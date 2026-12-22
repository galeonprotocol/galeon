// SPDX-License-Identifier: GPL-3.0-or-later
// The parts of snarkjs this package calls. It ships no types.
declare module 'snarkjs' {
  import type { Groth16Proof } from './protocol.js'
  interface Memory {
    type: 'mem'
    data?: Uint8Array
  }
  export const wtns: {
    calculate(input: unknown, wasm: Memory, out: Memory): Promise<void>
  }
  export const groth16: {
    prove(
      zkey: Uint8Array,
      wtns: Uint8Array
    ): Promise<{ proof: Groth16Proof; publicSignals: string[] }>
    verify(vkey: unknown, publicSignals: readonly string[], proof: Groth16Proof): Promise<boolean>
  }
  export const zKey: {
    exportVerificationKey(zkey: Uint8Array): Promise<unknown>
  }
}

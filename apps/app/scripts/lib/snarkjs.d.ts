// SPDX-License-Identifier: GPL-3.0-or-later
// The parts of snarkjs this app calls. It ships no types.
declare module 'snarkjs' {
  export const groth16: {
    verify(vkey: unknown, publicSignals: readonly string[], proof: unknown): Promise<boolean>
    fullProve(
      input: unknown,
      wasm: string,
      zkey: string
    ): Promise<{ proof: unknown; publicSignals: string[] }>
  }
  export const wtns: {
    calculate(
      input: unknown,
      wasm: string,
      witness: { type: 'mem'; data?: Uint8Array }
    ): Promise<void>
  }
}

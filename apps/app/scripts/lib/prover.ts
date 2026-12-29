// SPDX-License-Identifier: GPL-3.0-or-later
// Makes proofs in Node with the files in public/circuits.
import { fileURLToPath } from 'node:url'
import type { Prover } from '@galeon/wallet-core'
import { groth16 } from 'snarkjs'

export const circuitFile = (name: string): string =>
  fileURLToPath(new URL(`../../public/circuits/${name}`, import.meta.url))

export const nodeProver: Prover = {
  prove: (circuit, input) =>
    groth16.fullProve(input, circuitFile(`${circuit}.wasm`), circuitFile(`${circuit}.zkey`)),
}

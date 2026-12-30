// SPDX-License-Identifier: GPL-3.0-or-later
// Makes proofs in Node with the published test keys.
import type { Prover } from '@galeon/wallet-core'
import { groth16 } from 'snarkjs'
import { keyFile } from './keys.js'

export const nodeProver: Prover = {
  prove: (circuit, input) =>
    groth16.fullProve(input, keyFile(`${circuit}.wasm`), keyFile(`${circuit}.zkey`)),
}

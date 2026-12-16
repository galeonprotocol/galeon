// SPDX-License-Identifier: GPL-3.0-or-later
// Loads the BLS12-381 circuits and throwaway keys built in ../bls12-381.
import { existsSync, readFileSync } from 'node:fs'
import { hash } from './public.mjs'
import { check, proofCurve } from './field.mjs'

const built = new URL('../bls12-381/.work/', import.meta.url)
// SHA-256 of each witness program. The keys are random on every build, so they can't be pinned.
const pins = {
  deposit: '8f8016a03a4e4803daf9383497622c6ab18484e07767dbb17ac6238c9f6da56a',
  v2_1x1: '2e7f5c15b4a8d1f82c491f478c7a214f2ff934b3a69aeac72ba9bd891b7c58a3',
  v2_1x5: '75a24cbf0d9b0e5813a82f32ca82fcce312d62cee9885f55aafdde0f9edefc0d',
  ragequit: '75d68d8f2731b636548feda6616e709ebfd52e6adeba82323cd62e0a72181f2b',
}
const read = (file) => {
  const url = new URL(file, built)
  check(existsSync(url), 'run `npm run build` in ../bls12-381 first')
  return readFileSync(url)
}
const name = (shape) => shape.replace('v2_', 'transact_')

export function proving(shape) {
  const wasm = read(`${name(shape)}_js/${name(shape)}.wasm`)
  check(hash(wasm) === pins[shape], 'artifact mismatch ' + shape)
  return [wasm, read(name(shape) + '.groth16.zkey')]
}
export const vkeys = Object.fromEntries(
  Object.keys(pins).map((shape) => [shape, JSON.parse(read(name(shape) + '.groth16.vkey.json'))])
)
for (const key of Object.values(vkeys)) check(key.curve === proofCurve, 'wrong curve')

// SPDX-License-Identifier: GPL-3.0-or-later
// Runs the verifiers that snarkjs generates on a local Anvil chain.
// The gas covers a bare verifier call. It leaves out the vault, hashing and transfers.
import assert from 'node:assert/strict'
import { callWords, deploy, withChain } from './anvil.mjs'
import { json, modulus, shapes, systems } from './common.mjs'

async function measure(shape, system) {
  const stem = `${shape}.${system}`
  const verifier = await deploy(stem)
  const signals = json(stem + '.public.json')
  const words = await callWords(system, json(stem + '.proof.json'), signals)
  assert(await verifier.accepts(words))
  const first = words.length - signals.length
  assert(!(await verifier.accepts(words.with(-1, words.at(-1) + 1n))), 'altered signal')
  assert(!(await verifier.accepts(words.with(first, modulus))), 'signal outside the field')
  assert(!(await verifier.accepts(words.with(1, words[1] ^ 1n))), 'altered proof')
  return { verifier: stem, gas: await verifier.gas(words) }
}

await withChain(async () => {
  const rows = []
  for (const shape of shapes) for (const system of systems) rows.push(await measure(shape, system))
  console.table(rows)
})
process.exit(0)

// SPDX-License-Identifier: GPL-3.0-or-later
// One witness per circuit, made of small public integers. Never use these values for real notes.
import { join } from 'node:path'
import { H, MODULUS, NOTE_TAG } from '@galeon/wallet-core'
import { groth16 } from 'snarkjs'
import { readJson } from '../src/files.mjs'

const token = 5n
const alice = { owner: 1n, nk: 2n, rk: 3n }
const bob = { owner: 11n, nk: 12n, rk: 13n }
const pad = (list, depth) => [...list, ...Array(depth - list.length).fill(0n)]
const precommitment = (n) => H(H(n.owner, n.secret), token, n.value, 0n)
const commitment = (n) => H(precommitment(n), n.label)
const keyLeaf = (k) => H(k.owner, H(k.nk), H(0n, k.rk))

// Alice deposits 7, withdraws 4 and keeps 3 as change.
const note = { ...alice, secret: 4n, value: 7n, time: 20n }
note.label = H(precommitment(note), 6n)
const change = { ...alice, secret: 24n, value: 3n, label: note.label }
const otherLeaf = H(NOTE_TAG, 99n, 21n)
const otherLabel = H(98n)

const keystoreRoot = H(keyLeaf(alice), keyLeaf(bob))
const stateRoot = H(H(NOTE_TAG, commitment(note), note.time), otherLeaf)
const associationSetRoot = H(H(note.label), otherLabel)
const nullifier = H(alice.nk, commitment(note))
const authority = {
  keystoreRoot,
  ownerAddress: alice.owner,
  privateNullifyingKey: alice.nk,
  privateRevocableKey: alice.rk,
  keystoreLeafIndex: 0,
  keystoreTreeDepth: 1,
  keystoreSiblings: pad([keyLeaf(bob)], 18),
}

/** The witness input of each circuit and its public signals, by name and in proof order. */
export const cases = {
  deposit: {
    input: {
      tokenId: token,
      value: note.value,
      context: 9n,
      noteAddressHash: H(note.owner, note.secret),
      depositSecret: 6n,
    },
    signals: {
      outputCommitment: commitment(note),
      tokenId: token,
      value: note.value,
      context: 9n,
    },
  },
  transact_1x1: {
    input: {
      ...authority,
      stateRoot,
      associationSetRoot,
      amountOut: 4n,
      tokenIdOut: token,
      context: 101n,
      noteSecret: [note.secret],
      value: [note.value],
      label: [note.label],
      tokenId: token,
      timestamp: [note.time],
      stateLeafIndex: [0],
      stateSiblings: [pad([otherLeaf], 22)],
      stateTreeDepth: [1],
      associationSetLeafIndex: [0],
      associationSetSiblings: [pad([otherLabel], 18)],
      associationSetTreeDepth: [1],
      outputNoteAddressHash: [H(change.owner, change.secret)],
      outputValue: [change.value],
      outputLabel: [change.label],
    },
    signals: {
      'nullifierHashes[0]': nullifier,
      'outputCommitments[0]': commitment(change),
      stateRoot,
      keystoreRoot,
      associationSetRoot,
      amountOut: 4n,
      tokenIdOut: token,
      context: 101n,
    },
  },
  ragequit: {
    input: {
      ...authority,
      value: note.value,
      tokenId: token,
      label: note.label,
      noteSecret: note.secret,
      metadata: 0n,
    },
    signals: {
      nullifierHash: nullifier,
      commitment: commitment(note),
      keystoreRoot,
      ownerAddress: note.owner,
      value: note.value,
      tokenId: token,
      label: note.label,
    },
  },
}

export const prove = (folder, name) =>
  groth16.fullProve(cases[name].input, join(folder, name + '.wasm'), join(folder, name + '.zkey'))

/** Altered copies of a valid proof, by description. A verifier has to refuse every one. */
export function alterations(vkey, { proof, publicSignals }) {
  const altered = {}
  publicSignals.forEach((value, i) => {
    const changed = String((BigInt(value) + 1n) % MODULUS)
    altered[`signal ${i} plus one`] = { proof, publicSignals: publicSignals.with(i, changed) }
  })
  // The same value to the pairing, but written outside the field.
  const alias = String(BigInt(publicSignals[0]) + MODULUS)
  altered['signal 0 plus the field size'] = { proof, publicSignals: publicSignals.with(0, alias) }
  const swapped = publicSignals.with(0, publicSignals[1]).with(1, publicSignals[0])
  altered['first two signals swapped'] = { proof, publicSignals: swapped }
  altered['one signal missing'] = { proof, publicSignals: publicSignals.slice(1) }
  // Valid points of the right group in the wrong place, so only the pairing can refuse them.
  const { pi_a, pi_c } = proof
  altered['A replaced'] = { proof: { ...proof, pi_a: pi_c }, publicSignals }
  altered['B replaced'] = { proof: { ...proof, pi_b: vkey.vk_beta_2 }, publicSignals }
  altered['C replaced'] = { proof: { ...proof, pi_c: pi_a }, publicSignals }
  return altered
}

export const verify = (vkey, { proof, publicSignals }) => groth16.verify(vkey, publicSignals, proof)
export const vkeyIn = (folder, name) => readJson(join(folder, name + '.vkey.json'))

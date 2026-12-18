// SPDX-License-Identifier: GPL-3.0-or-later
// Small public integers. Never use these values or keys for real notes.
import { H, noteTag } from './common.mjs'

const token = 5n
const alice = { owner: 1n, nk: 2n, rk: 3n }
const bob = { owner: 11n, nk: 12n, rk: 13n }
const pad = (list, depth) => [...list, ...Array(depth - list.length).fill(0n)]
const precommitment = (n) => H(H(n.owner, n.secret), token, n.value, 0)
const commitment = (n) => H(precommitment(n), n.label)
const keyLeaf = (k) => H(k.owner, H(k.nk), H(0, k.rk))

// Alice deposits 7, withdraws 4 and keeps 3 as change.
const note = { ...alice, secret: 4n, value: 7n, time: 20n }
note.label = H(precommitment(note), 6)
const change = { ...alice, secret: 24n, value: 3n, label: note.label }
const otherLeaf = H(noteTag, 99, 21)
const otherLabel = H(98)

const keystoreRoot = H(keyLeaf(alice), keyLeaf(bob))
const stateRoot = H(H(noteTag, commitment(note), note.time), otherLeaf)
const associationSetRoot = H(H(note.label), otherLabel)
const authority = {
  keystoreRoot,
  ownerAddress: alice.owner,
  privateNullifyingKey: alice.nk,
  privateRevocableKey: alice.rk,
  keystoreLeafIndex: 0,
  keystoreTreeDepth: 1,
  keystoreSiblings: pad([keyLeaf(bob)], 18),
}
const nullifier = H(alice.nk, commitment(note))

export const cases = {
  deposit: {
    input: {
      tokenId: token,
      value: note.value,
      context: 9n,
      noteAddressHash: H(note.owner, note.secret),
      depositSecret: 6n,
    },
    signals: [commitment(note), token, note.value, 9n],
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
    signals: [
      nullifier,
      commitment(change),
      stateRoot,
      keystoreRoot,
      associationSetRoot,
      4n,
      token,
      101n,
    ],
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
    signals: [nullifier, commitment(note), keystoreRoot, note.owner, note.value, token, note.label],
  },
}

// SPDX-License-Identifier: GPL-3.0-or-later
import { groth16 } from 'snarkjs'
import { proving, vkeys } from './pins.mjs'
import { H, check, commitment, keyLeaf, stateLeaf, path } from './field.mjs'
import { trees } from './history.mjs'
import { context, profile, leaves, unique } from './public.mjs'

export async function prove(shape, input) {
  const result = await groth16.fullProve(input, ...proving(shape))
  check(await groth16.verify(vkeys[shape], result.publicSignals, result.proof), 'invalid ' + shape)
  return result
}
function authority(w, ks) {
  const k = path(ks, keyLeaf(w.registration), 18)
  return {
    keystoreRoot: ks.root,
    ownerAddress: w.owner,
    privateNullifyingKey: w.nk,
    privateRevocableKey: w.rk,
    keystoreLeafIndex: k.index,
    keystoreTreeDepth: k.depth,
    keystoreSiblings: k.siblings,
  }
}
export function opening(log, w, n) {
  return prove('ragequit', {
    ...authority(w, trees(log).ks),
    value: n.value,
    tokenId: n.token,
    label: n.label,
    noteSecret: n.secret,
    metadata: 0n,
  })
}
export function transact(log, w, n, outputs, kind, data) {
  const { state, ks, asp } = trees(log)
  const leaf = unique(
    leaves(log).filter((x) => x.cm === commitment(n)),
    'input leaf'
  )
  const s = path(state, stateLeaf(leaf), 22)
  const a = path(asp, H(n.label), 18)
  return prove(kind, {
    ...authority(w, ks),
    stateRoot: state.root,
    associationSetRoot: asp.root,
    amountOut: data.gross,
    tokenIdOut: data.gross ? profile.token : 0n,
    context: context(kind, data),
    noteSecret: [n.secret],
    value: [n.value],
    label: [n.label],
    tokenId: n.token,
    timestamp: [leaf.time],
    stateLeafIndex: [s.index],
    stateSiblings: [s.siblings],
    stateTreeDepth: [s.depth],
    associationSetLeafIndex: [a.index],
    associationSetSiblings: [a.siblings],
    associationSetTreeDepth: [a.depth],
    outputNoteAddressHash: outputs.map((o) => H(o.owner, o.secret)),
    outputValue: outputs.map((o) => o.value),
    outputLabel: outputs.map((o) => o.label),
  })
}

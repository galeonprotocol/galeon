// SPDX-License-Identifier: GPL-3.0-or-later
// Witness inputs for the Privacy Pools v2 circuits and the public signals each must produce.
import { check } from './errors.js'
import { type WalletEvent, outputLeaves } from './events.js'
import { H, field } from './field.js'
import type { WalletKeys } from './keys.js'
import { type DepositPlan, type Note, commitment, noteAddressHash, nullifier } from './notes.js'
import { DEPTH, type Trees, keyLeaf, merklePath, rootOf, stateLeaf, treesOf } from './trees.js'

export type CircuitName = 'deposit' | 'transact_1x1' | 'ragequit'
export type Signal = bigint | number
export type CircuitInput = Readonly<
  Record<string, Signal | readonly Signal[] | readonly Signal[][]>
>

/** A witness input and the public signals a correct proof of it carries. */
export interface CircuitRequest {
  readonly circuit: CircuitName
  readonly input: CircuitInput
  readonly publicSignals: readonly bigint[]
}

/** `context` binds the proof to the operation. The vault defines it; it must be a nonzero field. */
const contextOf = (x: bigint): bigint => {
  check(field(x) !== 0n, 'zero context')
  return x
}

export function depositInputs(plan: DepositPlan, context: bigint): CircuitRequest {
  const n = plan.note
  const ctx = contextOf(context)
  check(n.value > 0n && n.parent === 0n, 'deposit intent')
  return {
    circuit: 'deposit',
    input: {
      tokenId: n.token,
      value: n.value,
      noteAddressHash: noteAddressHash(n),
      depositSecret: plan.depositSecret,
      context: ctx,
    },
    publicSignals: [plan.commitment, n.token, n.value, ctx],
  }
}

function authority(keys: WalletKeys, trees: Trees) {
  const k = merklePath(trees.keystore, keyLeaf(keys.registration), DEPTH.keystore)
  return {
    keystoreRoot: rootOf(trees.keystore),
    ownerAddress: keys.owner,
    privateNullifyingKey: keys.nk,
    privateRevocableKey: keys.rk,
    keystoreLeafIndex: k.index,
    keystoreTreeDepth: k.depth,
    keystoreSiblings: k.siblings,
  }
}

function ownedInput(keys: WalletKeys, n: Note): bigint {
  check(n.owner === keys.owner && n.token === keys.config.token, 'input owner')
  return commitment(n)
}

/** Public exit of one note: reveals the opening and its nullifier. */
export function ragequitInputs(
  keys: WalletKeys,
  log: readonly WalletEvent[],
  n: Note
): CircuitRequest {
  const cm = ownedInput(keys, n)
  const trees = treesOf(log)
  const auth = authority(keys, trees)
  const input = {
    ...auth,
    value: n.value,
    tokenId: n.token,
    label: n.label,
    noteSecret: n.secret,
    metadata: 0n,
  }
  const signals = [nullifier(auth.privateNullifyingKey, cm), cm, auth.keystoreRoot, keys.owner]
  return { circuit: 'ragequit', input, publicSignals: [...signals, n.value, n.token, n.label] }
}

/** Spends one note into one output; the rest, if any, is paid out as `amountOut`. */
export function transactInputs(
  keys: WalletKeys,
  log: readonly WalletEvent[],
  n: Note,
  out: Note,
  context: bigint
): CircuitRequest {
  const cm = ownedInput(keys, n)
  const ctx = contextOf(context)
  check(out.label === n.label && out.token === n.token && out.value >= 0n, 'output note')
  const amountOut = n.value - out.value
  check(amountOut >= 0n, 'value')
  const leaf = outputLeaves(log).filter((x) => x.cm === cm)
  // The same note can be in the tree twice. Either place will do, and only one can be spent.
  check(leaf.length > 0, 'input leaf')
  const trees = treesOf(log)
  const s = merklePath(trees.state, stateLeaf(leaf[0]), DEPTH.state)
  const a = merklePath(trees.asp, H(n.label), DEPTH.asp)
  const auth = authority(keys, trees)
  const roots = { stateRoot: rootOf(trees.state), associationSetRoot: rootOf(trees.asp) }
  const tokenOut = amountOut ? n.token : 0n
  const input = {
    ...auth,
    ...roots,
    amountOut,
    tokenIdOut: tokenOut,
    context: ctx,
    noteSecret: [n.secret],
    value: [n.value],
    label: [n.label],
    tokenId: n.token,
    timestamp: [leaf[0].time],
    stateLeafIndex: [s.index],
    stateSiblings: [s.siblings],
    stateTreeDepth: [s.depth],
    associationSetLeafIndex: [a.index],
    associationSetSiblings: [a.siblings],
    associationSetTreeDepth: [a.depth],
    outputNoteAddressHash: [noteAddressHash(out)],
    outputValue: [out.value],
    outputLabel: [out.label],
  }
  const nf = nullifier(auth.privateNullifyingKey, cm)
  const tail = [roots.associationSetRoot, amountOut, tokenOut, ctx]
  const publicSignals = [nf, commitment(out), roots.stateRoot, auth.keystoreRoot, ...tail]
  return { circuit: 'transact_1x1', input, publicSignals }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Circuit-specific arithmetic and encodings. Never reduce wire inputs.
import { poseidon1, poseidon2, poseidon3, poseidon4 } from 'poseidon-lite'
import { LeanIMT } from '@zk-kit/lean-imt'

const poseidon = [null, poseidon1, poseidon2, poseidon3, poseidon4]
export const modulus =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n
export const width = 32
export const proofCurve = 'bn128'
export const decimalDigits = 77
const tag = 3791694183000795315792098099581407680958131641292811872617553086713867485913n

export function check(test, reason) {
  if (!test) throw new Error(reason)
}
export function field(x) {
  check(typeof x === 'bigint' && x >= 0n && x < modulus, 'noncanonical field')
  return x
}
export const reduce = (bytes) => BigInt('0x' + Buffer.from(bytes).toString('hex')) % modulus
export const H = (...args) => poseidon[args.length](args.map(field))
export const pre = (n) => H(H(n.owner, n.secret), n.token, n.value, 0n)
export const commitment = (n) => H(pre(n), n.label)
export const stateLeaf = (e) => H(tag, e.cm, e.time)
export const keyLeaf = (k) => H(k.owner, k.nkh, k.auth)
export const leafSet = (leaves) => {
  const t = new LeanIMT((a, b) => H(a, b))
  if (leaves.length) t.insertMany(leaves)
  return t
}
export function path(tree, leaf, max) {
  const i = tree.indexOf(leaf)
  check(i >= 0, 'missing leaf')
  const { siblings, index } = tree.generateProof(i)
  return {
    index,
    depth: siblings.length,
    siblings: siblings.concat(Array(max - siblings.length).fill(0n)),
  }
}

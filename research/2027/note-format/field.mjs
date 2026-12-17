// SPDX-License-Identifier: GPL-3.0-or-later
// Circuit-specific arithmetic and encodings. Never reduce wire inputs.
import bls from 'poseidon-bls12381'
import { LeanIMT } from '@zk-kit/lean-imt'

export const modulus =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n
export const width = 32
export const proofCurve = 'bls12381'
export const decimalDigits = 115 // proof points use the 381-bit base field

export function check(test, reason) {
  if (!test) throw new Error(reason)
}
export function field(x) {
  check(typeof x === 'bigint' && x >= 0n && x < modulus, 'noncanonical field')
  return x
}
export const reduce = (bytes) => BigInt('0x' + Buffer.from(bytes).toString('hex')) % modulus
export const H = (...args) => bls['poseidon' + args.length](args.map(field))
const tag = H(BigInt('0x' + Buffer.from('privacy_pools_note').toString('hex')))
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

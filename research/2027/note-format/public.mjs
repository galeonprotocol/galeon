// SPDX-License-Identifier: GPL-3.0-or-later
// Shared encodings. No wallet state or witnesses.
import { createHash } from 'node:crypto'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { check, reduce, width } from './field.mjs'

export const profile = {
  chain: 31337n,
  vault: 101n,
  token: 102n,
  adapter: 103n,
  processor: 104n,
  keystore: 105n,
  birthday: 1,
  deployment: 1n,
  feeTo: 106n,
}
export const hex = (b) => Buffer.from(b).toString('hex')
export const num = (b) => BigInt('0x' + hex(b))
export const raw = (s) => Buffer.from(s, 'hex')
export const hash = (data) => createHash('sha256').update(data).digest('hex')
export function uint(x, size = width) {
  const v = BigInt(x)
  check(v >= 0n && v < 1n << BigInt(size * 8), 'integer width')
  return raw(v.toString(16).padStart(size * 2, '0'))
}
export const domain = (p) => Buffer.concat([uint(p.chain, 32), uint(p.vault, 20)])
export const depositId = (cm) =>
  hash(Buffer.concat([Buffer.from('Galeon/D1'), domain(profile), uint(cm)]))
export const address = (pub) =>
  num(keccak_256(secp256k1.Point.fromBytes(pub).toBytes(false).slice(1)).slice(-20))

// Typed, sorted local transcript for fixtures only. No ABI implied.
export function canonical(x) {
  if (typeof x === 'bigint') return 'i' + x
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']'
  if (x && typeof x === 'object') {
    return (
      '{' +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(x[k]))
        .join(',') +
      '}'
    )
  }
  check(x !== undefined, 'missing field')
  return JSON.stringify(x)
}
export const digest = (x) => hash(canonical(x))
export const same = (a, b) => canonical(a) === canonical(b)
export const consent = (body) => raw(digest(['Galeon/evidence/v1', profile, body]))
export const context = (kind, data) => {
  const x = reduce(raw(digest([profile.chain, profile.vault, kind, data])))
  check(x !== 0n, 'zero context')
  return x
}
export const row = (e) => ({ tx: e.tx, blockHash: e.blockHash, index: e.index })
export const ref = (e) => ({ tx: e.tx, index: e.index })
export const operations = (log) => log.filter((e) => e.outputs)
export const leaves = (log) => operations(log).flatMap((e) => e.outputs)
export const spends = (log) => operations(log).filter((e) => e.kind !== 'deposit')
export const keys = (log) => [
  ...new Map(log.filter((e) => e.kind === 'key').map((e) => [e.owner, e])).values(),
]
export const unique = (a, error) => {
  check(a.length === 1, error)
  return a[0]
}

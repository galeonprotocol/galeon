// SPDX-License-Identifier: GPL-3.0-or-later
// BLS12-381 scalar field arithmetic and Poseidon. Values read from the wire are never reduced.
import { poseidon1, poseidon2, poseidon3, poseidon4 } from 'poseidon-bls12381'
import { toBigInt, utf8ToBytes } from './bytes.js'
import { check } from './errors.js'

/** Order of the BLS12-381 scalar field. */
export const MODULUS =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n

/** Byte width of one encoded field element. */
export const FIELD_BYTES = 32

/** Returns `x` if it is a canonical field element; rejects anything else. Never reduces. */
export function field(x: bigint): bigint {
  check(typeof x === 'bigint' && x >= 0n && x < MODULUS, 'noncanonical field')
  return x
}

/** Reduces locally derived key material into the field. Never use on wire input. */
export const reduce = (bytes: Uint8Array): bigint => toBigInt(bytes) % MODULUS

const POSEIDON = [poseidon1, poseidon2, poseidon3, poseidon4]

/** Poseidon over the BLS12-381 scalar field, for one to four canonical inputs. */
export function H(...inputs: bigint[]): bigint {
  const fn = POSEIDON[inputs.length - 1]
  check(fn !== undefined, 'hash arity')
  return fn(inputs.map(field))
}

/** Domain tag in state leaves: Poseidon of the ASCII bytes `privacy_pools_note`. */
export const NOTE_TAG = H(toBigInt(utf8ToBytes('privacy_pools_note')))

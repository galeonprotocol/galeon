// SPDX-License-Identifier: GPL-3.0-or-later
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { check } from './errors.js'

export { concatBytes, utf8ToBytes }

/** Lowercase hex without a prefix. */
export const toHex = (bytes: Uint8Array): string => bytesToHex(bytes)

/** Parses lowercase or uppercase hex without a prefix. */
export function fromHex(text: string): Uint8Array {
  check(typeof text === 'string' && /^([0-9a-fA-F]{2})*$/.test(text), 'hex')
  return hexToBytes(text)
}

/** Big-endian unsigned integer of the given bytes. */
export function toBigInt(bytes: Uint8Array): bigint {
  return bytes.length ? BigInt('0x' + bytesToHex(bytes)) : 0n
}

/** Big-endian encoding of `x` in exactly `size` bytes; rejects values that do not fit. */
export function uint(x: bigint | number, size = 32): Uint8Array {
  check(typeof x === 'bigint' || Number.isSafeInteger(x), 'integer width')
  const v = BigInt(x)
  check(v >= 0n && v < 1n << BigInt(size * 8), 'integer width')
  return hexToBytes(v.toString(16).padStart(size * 2, '0'))
}

/** SHA-256 as lowercase hex. */
export const sha256Hex = (data: Uint8Array | string): string =>
  bytesToHex(sha256(typeof data === 'string' ? utf8ToBytes(data) : data))

/** Cryptographically secure random bytes from Web Crypto. */
export function randomBytes(size: number): Uint8Array {
  const out = new Uint8Array(size)
  globalThis.crypto.getRandomValues(out)
  return out
}

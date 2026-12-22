/**
 * ERC-5564 stealth meta-addresses: `st:base:0x<spending:33><viewing:33>`.
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { bytesToHex, hexToBytes } from './utils'
import type { StealthMetaAddress } from './types'

// `base` is Base's registered short name. ERC-5564 uses it to name the chain to pay on.
const PREFIX = 'st:base:0x'

/** Throw unless the bytes are a compressed secp256k1 point on the curve. */
export function assertCompressedPoint(bytes: Uint8Array, name: string): void {
  if (bytes.length !== 33) {
    throw new Error(`${name} must be 33 bytes (compressed)`)
  }
  try {
    secp256k1.Point.fromBytes(bytes)
  } catch {
    throw new Error(`${name} is not a valid secp256k1 point`)
  }
}

/**
 * Parse a stealth meta-address into its spending and viewing public keys.
 *
 * @param stealthMetaAddress - Meta-address in the format st:base:0x<spending:33><viewing:33>
 * @throws Error if the prefix, length or hex is invalid, or a key is not on the curve
 */
export function parseStealthMetaAddress(stealthMetaAddress: StealthMetaAddress): {
  spendingPublicKey: Uint8Array
  viewingPublicKey: Uint8Array
} {
  if (!stealthMetaAddress.startsWith(PREFIX)) {
    throw new Error('Invalid stealth meta-address: must start with "st:base:0x"')
  }

  // hexToBytes drops a leading 0x, so a second one would give one address two spellings
  const hex = stealthMetaAddress.slice(PREFIX.length)
  if (hex.startsWith('0x')) {
    throw new Error('Invalid stealth meta-address: repeated 0x prefix')
  }

  const bytes = hexToBytes(hex)
  if (bytes.length !== 66) {
    throw new Error(`Invalid stealth meta-address length: expected 66 bytes, got ${bytes.length}`)
  }

  const spendingPublicKey = bytes.slice(0, 33)
  const viewingPublicKey = bytes.slice(33, 66)
  assertCompressedPoint(spendingPublicKey, 'Spending public key')
  assertCompressedPoint(viewingPublicKey, 'Viewing public key')
  return { spendingPublicKey, viewingPublicKey }
}

/**
 * Format compressed public keys into a stealth meta-address.
 *
 * @param spendingPublicKey - 33-byte compressed spending public key
 * @param viewingPublicKey - 33-byte compressed viewing public key
 * @throws Error if a key is not a compressed point on the curve
 */
export function formatStealthMetaAddress(
  spendingPublicKey: Uint8Array,
  viewingPublicKey: Uint8Array
): StealthMetaAddress {
  assertCompressedPoint(spendingPublicKey, 'Spending public key')
  assertCompressedPoint(viewingPublicKey, 'Viewing public key')
  return `${PREFIX}${bytesToHex(spendingPublicKey)}${bytesToHex(viewingPublicKey)}`
}

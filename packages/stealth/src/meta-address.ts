/**
 * ERC-5564 stealth meta-addresses: `st:<shortName>:0x<spending:33><viewing:33>`,
 * where the short name is the network's (see chains.ts).
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { metaAddressPrefix, type SupportedChainId } from './chains'
import { bytesToHex, hexToBytes } from './utils'
import type { StealthMetaAddress } from './types'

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
 * @param stealthMetaAddress - Meta-address in the format st:<shortName>:0x<spending:33><viewing:33>
 * @param chainId - Network to pay on. Only its own prefix is accepted
 * @throws Error if the chain ID is unsupported, the prefix, length or hex is invalid,
 *   or a key is not on the curve
 */
export function parseStealthMetaAddress(
  stealthMetaAddress: StealthMetaAddress,
  chainId: SupportedChainId
): {
  spendingPublicKey: Uint8Array
  viewingPublicKey: Uint8Array
} {
  const prefix = metaAddressPrefix(chainId)
  if (!stealthMetaAddress.startsWith(prefix)) {
    throw new Error(
      `Invalid stealth meta-address: must start with "${prefix}" on chain ID ${chainId}`
    )
  }

  // hexToBytes drops a leading 0x, so a second one would give one address two spellings
  const hex = stealthMetaAddress.slice(prefix.length)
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
 * @param chainId - Network the address is for
 * @throws Error if the chain ID is unsupported or a key is not a compressed point on the curve
 */
export function formatStealthMetaAddress(
  spendingPublicKey: Uint8Array,
  viewingPublicKey: Uint8Array,
  chainId: SupportedChainId
): StealthMetaAddress {
  const prefix = metaAddressPrefix(chainId)
  assertCompressedPoint(spendingPublicKey, 'Spending public key')
  assertCompressedPoint(viewingPublicKey, 'Viewing public key')
  return `${prefix}${bytesToHex(spendingPublicKey)}${bytesToHex(viewingPublicKey)}`
}

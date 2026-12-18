/**
 * ERC-5564 scheme 1 stealth addresses (secp256k1, keccak256).
 *
 * The shared secret is keccak256 of the 33-byte compressed ECDH point, as the
 * standard and the ScopeLift reference SDK compute it, so addresses made here
 * can be found by other ERC-5564 wallets and the other way round. The test
 * suite checks these functions against vectors from the reference SDK
 * (test-vectors/erc5564-scheme1.json).
 *
 * New code uses these functions. The legacy x-only functions in address.ts
 * exist only to read announcements the Mantle prototype already made.
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import type { StealthAddressResult, StealthMetaAddress } from './types'
import { stealthAddressFromEphemeral, stealthKeyFor, viewTagFor } from './stealth-core'

/**
 * Generate an ERC-5564 stealth address for a payment, with a random
 * ephemeral key.
 *
 * @param stealthMetaAddress - Recipient's stealth meta-address
 * @returns Stealth address, ephemeral public key (33 bytes), and view tag
 *
 * @example
 * ```ts
 * const { stealthAddress, ephemeralPublicKey, viewTag } =
 *   generateErc5564StealthAddress(recipient.stealthMetaAddress)
 * // Pay stealthAddress, then announce ephemeralPublicKey with viewTag as
 * // the first metadata byte
 * ```
 */
export function generateErc5564StealthAddress(
  stealthMetaAddress: StealthMetaAddress
): StealthAddressResult {
  return stealthAddressFromEphemeral(
    stealthMetaAddress,
    secp256k1.utils.randomSecretKey(),
    'compressed'
  )
}

/**
 * Generate an ERC-5564 stealth address with a given ephemeral private key.
 * For tests and reproducible output; payments use
 * `generateErc5564StealthAddress`.
 *
 * @param stealthMetaAddress - Recipient's stealth meta-address
 * @param ephemeralPrivateKey - 32-byte ephemeral private key in [1, n-1]
 * @throws Error if the ephemeral private key is not 32 bytes or out of range
 */
export function generateErc5564StealthAddressDeterministic(
  stealthMetaAddress: StealthMetaAddress,
  ephemeralPrivateKey: Uint8Array
): StealthAddressResult {
  return stealthAddressFromEphemeral(stealthMetaAddress, ephemeralPrivateKey, 'compressed')
}

/**
 * ERC-5564 view tag: the first byte of the hashed shared secret. Lets a
 * scanner skip 255 of 256 announcements with one ECDH.
 *
 * @param ephemeralPublicKey - 33-byte compressed ephemeral public key
 * @param viewingPrivateKey - 32-byte viewing private key
 * @throws Error if keys have invalid lengths
 */
export function computeErc5564ViewTag(
  ephemeralPublicKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): number {
  return viewTagFor(ephemeralPublicKey, viewingPrivateKey, 'compressed')
}

/**
 * ERC-5564 stealth private key and address for an announcement.
 *
 * @param ephemeralPublicKey - 33-byte compressed ephemeral public key
 * @param spendingPrivateKey - Recipient's 32-byte spending private key
 * @param viewingPrivateKey - Recipient's 32-byte viewing private key
 * @throws Error if keys have invalid lengths
 */
export function deriveErc5564StealthPrivateKey(
  ephemeralPublicKey: Uint8Array,
  spendingPrivateKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): { stealthAddress: `0x${string}`; stealthPrivateKey: Uint8Array } {
  return stealthKeyFor(ephemeralPublicKey, spendingPrivateKey, viewingPrivateKey, 'compressed')
}

/**
 * Legacy stealth address functions of the Mantle prototype.
 *
 * These hash the 32-byte x coordinate of the ECDH shared point. ERC-5564
 * scheme 1 hashes the 33-byte compressed point, so addresses made here do not
 * match other ERC-5564 wallets. Use them only to read announcements the
 * prototype already made; new code uses the functions in erc5564.ts.
 *
 * The unprefixed names (`generateStealthAddress`, `computeViewTag`, ...) are
 * deprecated aliases of the legacy functions, kept so the prototype apps keep
 * their behaviour.
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import type { StealthAddressResult, StealthMetaAddress } from './types'
import { stealthAddressFromEphemeral, stealthKeyFor, viewTagFor } from './stealth-core'

/**
 * Generate a legacy (x-only) stealth address with a random ephemeral key.
 *
 * @param stealthMetaAddress - Recipient's stealth meta-address (st:eth: or st:mnt:)
 * @returns Stealth address, ephemeral public key, and view tag
 */
export function generateLegacyStealthAddress(
  stealthMetaAddress: StealthMetaAddress
): StealthAddressResult {
  return stealthAddressFromEphemeral(
    stealthMetaAddress,
    secp256k1.utils.randomSecretKey(),
    'legacy-x-only'
  )
}

/**
 * Generate a legacy (x-only) stealth address with a given ephemeral key.
 *
 * @param stealthMetaAddress - Recipient's stealth meta-address
 * @param ephemeralPrivateKey - 32-byte ephemeral private key in [1, n-1]
 * @throws Error if the ephemeral private key is not 32 bytes or out of range
 */
export function generateLegacyStealthAddressDeterministic(
  stealthMetaAddress: StealthMetaAddress,
  ephemeralPrivateKey: Uint8Array
): StealthAddressResult {
  return stealthAddressFromEphemeral(stealthMetaAddress, ephemeralPrivateKey, 'legacy-x-only')
}

/**
 * Legacy (x-only) view tag for an ephemeral public key and viewing key.
 *
 * @param ephemeralPublicKey - 33-byte compressed ephemeral public key
 * @param viewingPrivateKey - 32-byte viewing private key
 * @returns Single-byte view tag (0-255)
 * @throws Error if keys have invalid lengths
 */
export function computeLegacyViewTag(
  ephemeralPublicKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): number {
  return viewTagFor(ephemeralPublicKey, viewingPrivateKey, 'legacy-x-only')
}

/**
 * Legacy (x-only) stealth private key and address for an announcement.
 *
 * @param ephemeralPublicKey - 33-byte compressed ephemeral public key from announcement
 * @param spendingPrivateKey - Recipient's 32-byte spending private key
 * @param viewingPrivateKey - Recipient's 32-byte viewing private key
 * @throws Error if keys have invalid lengths
 */
export function deriveLegacyStealthPrivateKey(
  ephemeralPublicKey: Uint8Array,
  spendingPrivateKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): { stealthAddress: `0x${string}`; stealthPrivateKey: Uint8Array } {
  return stealthKeyFor(ephemeralPublicKey, spendingPrivateKey, viewingPrivateKey, 'legacy-x-only')
}

/** @deprecated Legacy x-only encoding. Use `generateErc5564StealthAddress`. */
export const generateStealthAddress = generateLegacyStealthAddress

/** @deprecated Legacy x-only encoding. Use `generateErc5564StealthAddressDeterministic`. */
export const generateStealthAddressDeterministic = generateLegacyStealthAddressDeterministic

/** @deprecated Legacy x-only encoding. Use `computeErc5564ViewTag`. */
export const computeViewTag = computeLegacyViewTag

/** @deprecated Legacy x-only encoding. Use `deriveErc5564StealthPrivateKey`. */
export const deriveStealthPrivateKey = deriveLegacyStealthPrivateKey

/**
 * Null ephemeral public key for EOA payments (33 zero bytes).
 * Used when recipient is a regular wallet without stealth keys.
 */
export const NULL_EPHEMERAL_PUBKEY = new Uint8Array(33)

/**
 * Null view tag for EOA payments.
 * Used when recipient is a regular wallet without stealth keys.
 */
export const NULL_VIEW_TAG = 0

/**
 * Prepare payment parameters for a regular EOA recipient.
 *
 * Use this when paying to a regular wallet address (not a stealth meta-address).
 * The sender still gets privacy benefits when using Fog Mode, but the recipient
 * receives funds at their public address.
 *
 * @param recipientAddress - Regular Ethereum address (0x...)
 * @returns Payment parameters for contract call
 *
 * @example
 * ```ts
 * // Fog Mode: pay to regular wallet with sender privacy
 * const params = prepareEOAPayment('0x1234...abcd')
 *
 * // Use with GaleonRegistry.payNative
 * await contract.payNative(
 *   params.recipient,
 *   params.ephemeralPublicKey,
 *   params.viewTag,
 *   receiptHash,
 *   { value: amount }
 * )
 * ```
 */
export function prepareEOAPayment(recipientAddress: `0x${string}`): {
  recipient: `0x${string}`
  ephemeralPublicKey: Uint8Array
  viewTag: number
  isStealthRecipient: false
} {
  // Validate address format
  if (!recipientAddress.match(/^0x[0-9a-fA-F]{40}$/)) {
    throw new Error('Invalid Ethereum address format')
  }

  return {
    recipient: recipientAddress.toLowerCase() as `0x${string}`,
    ephemeralPublicKey: NULL_EPHEMERAL_PUBKEY,
    viewTag: NULL_VIEW_TAG,
    isStealthRecipient: false,
  }
}

/**
 * Prepare payment parameters for a stealth meta-address recipient.
 *
 * Use this when paying to a stealth meta-address. The recipient will be able
 * to scan for and claim this payment using their viewing/spending keys.
 * Part of the prototype payment flow, so it uses the legacy x-only encoding.
 *
 * @param stealthMetaAddress - Recipient's stealth meta-address (st:mnt:0x... or st:eth:0x...)
 * @returns Payment parameters for contract call
 *
 * @example
 * ```ts
 * const params = prepareStealthPayment('st:mnt:0x...')
 *
 * // Use with GaleonRegistry.payNative
 * await contract.payNative(
 *   params.recipient,
 *   params.ephemeralPublicKey,
 *   params.viewTag,
 *   receiptHash,
 *   { value: amount }
 * )
 * ```
 */
export function prepareStealthPayment(stealthMetaAddress: StealthMetaAddress): {
  recipient: `0x${string}`
  ephemeralPublicKey: Uint8Array
  viewTag: number
  isStealthRecipient: true
} {
  const result = generateLegacyStealthAddress(stealthMetaAddress)

  return {
    recipient: result.stealthAddress,
    ephemeralPublicKey: result.ephemeralPublicKey,
    viewTag: result.viewTag,
    isStealthRecipient: true,
  }
}

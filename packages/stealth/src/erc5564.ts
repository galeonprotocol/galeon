/**
 * ERC-5564 scheme 1 stealth addresses (secp256k1, keccak256, view tags).
 *
 * The shared secret is keccak256 of the 33-byte compressed ECDH point, as the
 * standard and the ScopeLift reference SDK compute it, so addresses made here
 * can be found by other ERC-5564 wallets and the other way round. The test
 * suite checks these functions against vectors from the reference SDK
 * (test-vectors/erc5564-scheme1.json).
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { assertCompressedPoint, parseStealthMetaAddress } from './meta-address'
import type { SupportedChainId } from './chains'
import { bytesToHex, scalarToBytes, validateBytes } from './utils'
import type { StealthAddressResult, StealthMetaAddress } from './types'

/** ERC-5564 scheme ID for secp256k1 with view tags */
export const SCHEME_ID = 1

/** secp256k1 curve order */
const CURVE_ORDER = secp256k1.Point.Fn.ORDER

/** Big-endian bytes to an integer. */
function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = 0n
  for (const byte of bytes) {
    value = (value << 8n) + BigInt(byte)
  }
  return value
}

/**
 * Throw unless a private key is 32 bytes and in [1, n-1].
 *
 * @throws Error if the key has the wrong length, is zero, or is not below the curve order
 */
export function validatePrivateKey(privateKey: Uint8Array, name: string): void {
  validateBytes(privateKey, 32, name)
  const scalar = bytesToBigInt(privateKey)
  if (scalar === 0n) {
    throw new Error(`${name} cannot be zero`)
  }
  if (scalar >= CURVE_ORDER) {
    throw new Error(`${name} must be less than curve order`)
  }
}

/** keccak256 of the compressed ECDH shared point. */
function hashSharedSecret(privateKey: Uint8Array, publicKey: Uint8Array): Uint8Array {
  return keccak_256(secp256k1.getSharedSecret(privateKey, publicKey, true))
}

/** Ethereum address of a secp256k1 public key, lower-case hex. */
function publicKeyToAddress(publicKey: Uint8Array): `0x${string}` {
  const point = secp256k1.Point.fromBytes(publicKey)
  const hash = keccak_256(point.toBytes(false).slice(1))
  return `0x${bytesToHex(hash.slice(-20))}`
}

/** Address of P_stealth = P_spending + hash(shared secret) * G. */
function stealthAddressFrom(
  sharedSecret: Uint8Array,
  spendingPublicKey: Uint8Array
): `0x${string}` {
  const tweak = secp256k1.Point.BASE.multiply(bytesToBigInt(sharedSecret) % CURVE_ORDER)
  const stealthPoint = secp256k1.Point.fromBytes(spendingPublicKey).add(tweak)
  return publicKeyToAddress(stealthPoint.toBytes(true))
}

/**
 * Generate an ERC-5564 stealth address for a payment, with a random
 * ephemeral key.
 *
 * @param stealthMetaAddress - Recipient's stealth meta-address
 * @param chainId - Network the payment is made on
 * @returns Stealth address, ephemeral public key (33 bytes), and view tag
 * @throws Error if the chain ID is unsupported, or the meta-address is malformed or for
 *   another network
 *
 * @example
 * ```ts
 * const { stealthAddress, ephemeralPublicKey, viewTag } =
 *   generateErc5564StealthAddress(recipientMetaAddress, 8453)
 * // Pay stealthAddress, then announce ephemeralPublicKey with viewTag as
 * // the first metadata byte
 * ```
 */
export function generateErc5564StealthAddress(
  stealthMetaAddress: StealthMetaAddress,
  chainId: SupportedChainId
): StealthAddressResult {
  return generateErc5564StealthAddressDeterministic(
    stealthMetaAddress,
    secp256k1.utils.randomSecretKey(),
    chainId
  )
}

/**
 * Generate an ERC-5564 stealth address with a given ephemeral private key.
 * For tests and reproducible output; payments use
 * `generateErc5564StealthAddress`.
 *
 * @param stealthMetaAddress - Recipient's stealth meta-address
 * @param ephemeralPrivateKey - 32-byte ephemeral private key in [1, n-1]
 * @param chainId - Network the payment is made on
 * @throws Error if the ephemeral key is invalid, the chain ID is unsupported, or the
 *   meta-address is malformed or for another network
 */
export function generateErc5564StealthAddressDeterministic(
  stealthMetaAddress: StealthMetaAddress,
  ephemeralPrivateKey: Uint8Array,
  chainId: SupportedChainId
): StealthAddressResult {
  validatePrivateKey(ephemeralPrivateKey, 'Ephemeral private key')

  const { spendingPublicKey, viewingPublicKey } = parseStealthMetaAddress(
    stealthMetaAddress,
    chainId
  )
  const sharedSecret = hashSharedSecret(ephemeralPrivateKey, viewingPublicKey)

  return {
    stealthAddress: stealthAddressFrom(sharedSecret, spendingPublicKey),
    ephemeralPublicKey: secp256k1.getPublicKey(ephemeralPrivateKey, true),
    viewTag: sharedSecret[0],
  }
}

/**
 * ERC-5564 view tag: the first byte of the hashed shared secret. Lets a
 * scanner skip 255 of 256 announcements with one ECDH.
 *
 * @param ephemeralPublicKey - 33-byte compressed ephemeral public key
 * @param viewingPrivateKey - 32-byte viewing private key in [1, n-1]
 * @throws Error if a key is invalid or the ephemeral key is not on the curve
 */
export function computeErc5564ViewTag(
  ephemeralPublicKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): number {
  validateBytes(ephemeralPublicKey, 33, 'Ephemeral public key')
  validatePrivateKey(viewingPrivateKey, 'Viewing private key')
  return hashSharedSecret(viewingPrivateKey, ephemeralPublicKey)[0]
}

/**
 * ERC-5564 stealth address for an announcement, computed without the spending
 * private key. A device that holds only the viewing key can find payments with
 * it, but cannot spend them.
 *
 * @param ephemeralPublicKey - 33-byte compressed ephemeral public key
 * @param spendingPublicKey - Recipient's 33-byte compressed spending public key
 * @param viewingPrivateKey - Recipient's 32-byte viewing private key in [1, n-1]
 * @throws Error if a key is invalid or not on the curve
 */
export function computeErc5564StealthAddress(
  ephemeralPublicKey: Uint8Array,
  spendingPublicKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): `0x${string}` {
  assertCompressedPoint(spendingPublicKey, 'Spending public key')
  validatePrivateKey(viewingPrivateKey, 'Viewing private key')
  return stealthAddressFrom(
    hashSharedSecret(viewingPrivateKey, ephemeralPublicKey),
    spendingPublicKey
  )
}

/**
 * ERC-5564 stealth private key and address for an announcement. Call it when
 * signing, with the `ephemeralPubKey` of a payment that a scan found. Never
 * share the result: with the viewing private key it reveals the spending
 * private key.
 *
 * @param ephemeralPublicKey - 33-byte compressed ephemeral public key
 * @param spendingPrivateKey - Recipient's 32-byte spending private key in [1, n-1]
 * @param viewingPrivateKey - Recipient's 32-byte viewing private key in [1, n-1]
 * @throws Error if a key is invalid or the ephemeral key is not on the curve
 */
export function deriveErc5564StealthPrivateKey(
  ephemeralPublicKey: Uint8Array,
  spendingPrivateKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): { stealthAddress: `0x${string}`; stealthPrivateKey: Uint8Array } {
  validateBytes(ephemeralPublicKey, 33, 'Ephemeral public key')
  validatePrivateKey(spendingPrivateKey, 'Spending private key')
  validatePrivateKey(viewingPrivateKey, 'Viewing private key')

  const sharedSecret = hashSharedSecret(viewingPrivateKey, ephemeralPublicKey)

  // k_stealth = k_spending + hash(shared secret) mod n
  const stealthScalar =
    (bytesToBigInt(spendingPrivateKey) + bytesToBigInt(sharedSecret)) % CURVE_ORDER
  const stealthPrivateKey = scalarToBytes(stealthScalar)

  return {
    stealthAddress: publicKeyToAddress(secp256k1.getPublicKey(stealthPrivateKey, true)),
    stealthPrivateKey,
  }
}

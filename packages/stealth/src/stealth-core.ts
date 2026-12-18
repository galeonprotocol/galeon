/**
 * Scheme 1 stealth address primitives (secp256k1, keccak256), shared by the
 * ERC-5564 path (erc5564.ts) and the legacy prototype path (address.ts).
 *
 * The two paths differ only in which bytes of the ECDH shared point are hashed:
 *
 * - `compressed`: the 33-byte compressed point, as ERC-5564 scheme 1 and the
 *   reference SDK do.
 * - `legacy-x-only`: the 32-byte x coordinate, as the Mantle prototype did.
 *   Kept so announcements made by the prototype can still be read.
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes, validateBytes } from './utils'
import type { SharedSecretEncoding, StealthAddressResult, StealthMetaAddress } from './types'
import { parseStealthMetaAddress } from './keys'

/** secp256k1 curve order */
export const CURVE_ORDER = secp256k1.Point.Fn.ORDER

/** Big-endian bytes to a scalar mod the curve order. */
export function bytesToScalar(bytes: Uint8Array): bigint {
  let scalar = 0n
  for (const byte of bytes) {
    scalar = (scalar << 8n) + BigInt(byte)
  }
  return scalar % CURVE_ORDER
}

/** Scalar to 32 big-endian bytes. */
export function scalarToBytes(scalar: bigint): Uint8Array {
  return hexToBytes(scalar.toString(16).padStart(64, '0'))
}

/**
 * Check that a private key is in [1, n-1].
 *
 * @throws Error if the key is 0 or not below the curve order
 */
export function validatePrivateKeyRange(privateKey: Uint8Array, name: string): void {
  let scalar = 0n
  for (const byte of privateKey) {
    scalar = (scalar << 8n) + BigInt(byte)
  }
  if (scalar === 0n) {
    throw new Error(`${name} cannot be zero`)
  }
  if (scalar >= CURVE_ORDER) {
    throw new Error(`${name} must be less than curve order`)
  }
}

/**
 * keccak256 of the ECDH shared point between a private key and a public key,
 * encoded as `encoding` says.
 */
export function hashSharedSecret(
  privateKey: Uint8Array,
  publicKey: Uint8Array,
  encoding: SharedSecretEncoding
): Uint8Array {
  // noble returns the compressed point: 0x02/0x03 prefix, then x
  const sharedPoint = secp256k1.getSharedSecret(privateKey, publicKey, true)
  return keccak_256(encoding === 'compressed' ? sharedPoint : sharedPoint.slice(1))
}

/** Ethereum address of a secp256k1 public key, lower-case hex. */
export function publicKeyToAddress(publicKey: Uint8Array): `0x${string}` {
  const point = secp256k1.Point.fromBytes(publicKey)
  const hash = keccak_256(point.toBytes(false).slice(1))
  return `0x${bytesToHex(hash.slice(-20))}`
}

/**
 * Stealth address for a meta-address and a given ephemeral private key.
 *
 * @throws Error if the ephemeral key is not 32 bytes in [1, n-1], or the
 *   meta-address is malformed
 */
export function stealthAddressFromEphemeral(
  stealthMetaAddress: StealthMetaAddress,
  ephemeralPrivateKey: Uint8Array,
  encoding: SharedSecretEncoding
): StealthAddressResult {
  validateBytes(ephemeralPrivateKey, 32, 'Ephemeral private key')
  validatePrivateKeyRange(ephemeralPrivateKey, 'Ephemeral private key')

  const { spendingPublicKey, viewingPublicKey } = parseStealthMetaAddress(stealthMetaAddress)
  const ephemeralPublicKey = secp256k1.getPublicKey(ephemeralPrivateKey, true)
  const sharedSecret = hashSharedSecret(ephemeralPrivateKey, viewingPublicKey, encoding)

  // P_stealth = P_spending + hash(shared secret) * G
  const tweak = secp256k1.Point.BASE.multiply(bytesToScalar(sharedSecret))
  const stealthPoint = secp256k1.Point.fromBytes(spendingPublicKey).add(tweak)

  return {
    stealthAddress: publicKeyToAddress(stealthPoint.toBytes(true)),
    ephemeralPublicKey,
    viewTag: sharedSecret[0],
  }
}

/** View tag (first byte of the hashed shared secret) seen by the recipient. */
export function viewTagFor(
  ephemeralPublicKey: Uint8Array,
  viewingPrivateKey: Uint8Array,
  encoding: SharedSecretEncoding
): number {
  validateBytes(ephemeralPublicKey, 33, 'Ephemeral public key')
  validateBytes(viewingPrivateKey, 32, 'Viewing private key')
  return hashSharedSecret(viewingPrivateKey, ephemeralPublicKey, encoding)[0]
}

/** Stealth private key and address recovered by the recipient. */
export function stealthKeyFor(
  ephemeralPublicKey: Uint8Array,
  spendingPrivateKey: Uint8Array,
  viewingPrivateKey: Uint8Array,
  encoding: SharedSecretEncoding
): { stealthAddress: `0x${string}`; stealthPrivateKey: Uint8Array } {
  validateBytes(ephemeralPublicKey, 33, 'Ephemeral public key')
  validateBytes(spendingPrivateKey, 32, 'Spending private key')
  validateBytes(viewingPrivateKey, 32, 'Viewing private key')

  const sharedSecret = hashSharedSecret(viewingPrivateKey, ephemeralPublicKey, encoding)

  // k_stealth = k_spending + hash(shared secret) mod n
  const stealthScalar =
    (bytesToScalar(spendingPrivateKey) + bytesToScalar(sharedSecret)) % CURVE_ORDER
  const stealthPrivateKey = scalarToBytes(stealthScalar)

  return {
    stealthAddress: publicKeyToAddress(secp256k1.getPublicKey(stealthPrivateKey, true)),
    stealthPrivateKey,
  }
}

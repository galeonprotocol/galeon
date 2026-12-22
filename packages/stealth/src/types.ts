/**
 * Types for ERC-5564 scheme 1 stealth addresses.
 */

import type { ChainShortName } from './chains'

/**
 * Stealth meta-address: `st:<shortName>:0x` followed by the 33-byte compressed
 * spending public key and the 33-byte compressed viewing public key. The short
 * name is `base` or `basesep`.
 */
export type StealthMetaAddress = `st:${ChainShortName}:0x${string}`

/** Spending and viewing key pairs. The same keys serve every network. */
export interface StealthKeys {
  spendingPrivateKey: Uint8Array
  spendingPublicKey: Uint8Array
  viewingPrivateKey: Uint8Array
  viewingPublicKey: Uint8Array
}

/** Result of generating a stealth address for payment */
export interface StealthAddressResult {
  stealthAddress: `0x${string}`
  ephemeralPublicKey: Uint8Array
  viewTag: number
}

/** On-chain ERC-5564 announcement event data */
export interface Announcement {
  stealthAddress: `0x${string}`
  ephemeralPubKey: Uint8Array
  /** Announcement metadata; byte 0 is the view tag */
  metadata: Uint8Array
  txHash: `0x${string}`
  blockNumber: bigint
}

/** Payment found during scanning. Carries no private key. */
export interface ScannedPayment {
  stealthAddress: `0x${string}`
  /** Pass to `deriveErc5564StealthPrivateKey` to spend the payment */
  ephemeralPubKey: Uint8Array
  /** The announcement's metadata, unparsed; byte 0 is the view tag */
  metadata: Uint8Array
  txHash: `0x${string}`
  blockNumber: bigint
}

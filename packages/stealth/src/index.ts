/**
 * @galeon/stealth
 *
 * Shared EIP-5564 stealth address cryptography for Galeon.
 *
 * New code derives keys from a BIP-39 seed and uses the ERC-5564 functions:
 *
 * @example
 * ```ts
 * import {
 *   deriveStealthKeysFromMnemonic,
 *   generateErc5564StealthAddress,
 *   scanErc5564Announcements,
 * } from '@galeon/stealth'
 *
 * const keys = deriveStealthKeysFromMnemonic(mnemonic)
 * const payment = generateErc5564StealthAddress(keys.stealthMetaAddress)
 * const found = scanErc5564Announcements(announcements, keys.spendingPrivateKey, keys.viewingPrivateKey)
 * ```
 *
 * Signature-based keys, `createStealthClient` and the unprefixed address and
 * scan functions are the Mantle prototype's legacy path.
 */

// Re-export all types
export * from './types'

// Re-export key functions
export {
  deriveStealthKeys,
  derivePortKeys,
  derivePoolKeys,
  parseStealthMetaAddress,
  formatStealthMetaAddress,
  generateRandomPrivateKey,
  keccak256Hash,
} from './keys'

// Re-export seed-based key derivation
export {
  STEALTH_KEY_COIN_TYPE,
  STEALTH_KEY_PURPOSE,
  deriveStealthKeysFromMnemonic,
  deriveStealthKeysFromSeed,
  stealthKeyPaths,
  type SeedStealthKeyOptions,
} from './seed-keys'

// Re-export ERC-5564 scheme 1 address functions
export {
  computeErc5564ViewTag,
  deriveErc5564StealthPrivateKey,
  generateErc5564StealthAddress,
  generateErc5564StealthAddressDeterministic,
} from './erc5564'

// Re-export versioned Port key derivation
export {
  CURRENT_PORT_KEY_VERSION,
  derivePortKeysFromId,
  derivePortKeysVersioned,
  normalizePortId,
  portIndexFromId,
  resolvePortKeys,
  type PortKeyVersion,
} from './port-keys'

// Re-export legacy (x-only) address functions and their deprecated aliases
export {
  generateLegacyStealthAddress,
  generateLegacyStealthAddressDeterministic,
  computeLegacyViewTag,
  deriveLegacyStealthPrivateKey,
  generateStealthAddress,
  generateStealthAddressDeterministic,
  computeViewTag,
  deriveStealthPrivateKey,
  prepareEOAPayment,
  prepareStealthPayment,
  NULL_EPHEMERAL_PUBKEY,
  NULL_VIEW_TAG,
} from './address'

// Re-export scanning functions
export {
  scanErc5564Announcements,
  checkErc5564Announcement,
  scanLegacyAnnouncements,
  checkLegacyAnnouncement,
  scanAnnouncements,
  checkAnnouncement,
  buildAnnouncementMetadata,
} from './scan'

// Re-export config functions and constants
export {
  SCHEME_ID,
  chains,
  supportedTokens,
  getChainConfig,
  getContracts,
  getSupportedTokens,
  getTokenByAddress,
  getTokenBySymbol,
  isChainSupported,
  getExplorerTxUrl,
  getExplorerAddressUrl,
  updateContractAddresses,
} from './config'

// Import for createStealthClient
import { getChainConfig, getContracts, SCHEME_ID } from './config'
import { deriveStealthKeys, derivePortKeys } from './keys'
import { generateLegacyStealthAddress } from './address'
import { scanLegacyAnnouncements } from './scan'
import type {
  ChainConfig,
  StealthKeys,
  StealthAddressResult,
  Announcement,
  ScannedPayment,
  StealthMetaAddress,
  StealthChainPrefix,
} from './types'

/**
 * Options for creating a stealth client.
 */
export interface StealthClientOptions {
  /** Chain prefix for meta-addresses ('mnt' for Mantle, 'eth' for others). Defaults to 'mnt'. */
  chainPrefix?: StealthChainPrefix
}

/**
 * Stealth client for a specific chain.
 *
 * Provides a convenient interface for all stealth operations
 * with chain-specific configuration pre-loaded. It is the Mantle prototype's
 * client: signature-based keys and the legacy x-only encoding.
 */
export interface StealthClient {
  /** Chain ID this client is configured for */
  chainId: number

  /** Chain prefix used for meta-addresses */
  chainPrefix: StealthChainPrefix

  /** Chain configuration */
  config: ChainConfig

  /** Contract addresses */
  contracts: ChainConfig['contracts']

  /** EIP-5564 scheme ID */
  schemeId: number

  /**
   * Derive stealth keys from a wallet signature.
   * Uses the client's chainPrefix.
   * @see deriveStealthKeys
   */
  deriveKeys: (signature: `0x${string}`) => StealthKeys

  /**
   * Derive unique keys for a Port.
   * Uses the client's chainPrefix.
   * @see derivePortKeys
   */
  derivePortKeys: (masterSignature: `0x${string}`, portIndex: number) => StealthKeys

  /**
   * Generate a stealth address for a payment.
   * @see generateStealthAddress
   */
  generateAddress: (stealthMetaAddress: StealthMetaAddress) => StealthAddressResult

  /**
   * Scan announcements to find payments.
   * @see scanAnnouncements
   */
  scan: (
    announcements: Announcement[],
    spendingPrivateKey: Uint8Array,
    viewingPrivateKey: Uint8Array
  ) => ScannedPayment[]
}

/**
 * Create a chain-specific stealth client.
 *
 * The client provides a convenient interface for all stealth operations
 * with chain configuration and contract addresses pre-loaded.
 *
 * @param chainId - The chain ID to configure for (5003 = Mantle Sepolia, 5000 = Mantle)
 * @param options - Optional configuration (chainPrefix defaults to 'mnt')
 * @returns Configured stealth client
 *
 * @example
 * ```ts
 * const client = createStealthClient(5003) // Mantle Sepolia, uses st:mnt: prefix
 *
 * // Or with explicit prefix
 * const ethClient = createStealthClient(5003, { chainPrefix: 'eth' })
 *
 * // Derive keys from wallet signature
 * const keys = client.deriveKeys(signature)
 *
 * // Generate stealth address for payment
 * const { stealthAddress, ephemeralPublicKey } = client.generateAddress(
 *   recipient.stealthMetaAddress
 * )
 *
 * // Scan for incoming payments
 * const payments = client.scan(announcements, port.spendingKey, port.viewingKey)
 * ```
 */
export function createStealthClient(
  chainId: number,
  options: StealthClientOptions = {}
): StealthClient {
  const config = getChainConfig(chainId)
  const contracts = getContracts(chainId)
  const chainPrefix = options.chainPrefix ?? 'mnt'

  return {
    chainId,
    chainPrefix,
    config,
    contracts,
    schemeId: SCHEME_ID,
    deriveKeys: (sig) => deriveStealthKeys(sig, chainPrefix),
    derivePortKeys: (sig, index) => derivePortKeys(sig, index, chainPrefix),
    generateAddress: generateLegacyStealthAddress,
    scan: scanLegacyAnnouncements,
  }
}

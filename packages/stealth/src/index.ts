/**
 * @galeon/stealth
 *
 * ERC-5564 scheme 1 stealth addresses (secp256k1 with view tags), with
 * spending and viewing keys derived from a BIP-39 seed.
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
 * const found = scanErc5564Announcements(announcements, keys.spendingPublicKey, keys.viewingPrivateKey)
 * ```
 */

export * from './types'

export { parseStealthMetaAddress, formatStealthMetaAddress } from './meta-address'

export {
  STEALTH_KEY_COIN_TYPE,
  STEALTH_KEY_PURPOSE,
  deriveStealthKeysFromMnemonic,
  deriveStealthKeysFromSeed,
  stealthKeyPaths,
  type SeedStealthKeyOptions,
} from './seed-keys'

export {
  SCHEME_ID,
  computeErc5564StealthAddress,
  computeErc5564ViewTag,
  deriveErc5564StealthPrivateKey,
  generateErc5564StealthAddress,
  generateErc5564StealthAddressDeterministic,
} from './erc5564'

export { scanErc5564Announcements, checkErc5564Announcement } from './scan'

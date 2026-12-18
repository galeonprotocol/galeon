/**
 * Stealth keys from a BIP-39 seed.
 *
 * Spending and viewing keys are BIP-32 children of the seed, on these paths:
 *
 *   spending: m/5564'/60'/{account}'/0'
 *   viewing:  m/5564'/60'/{account}'/1'
 *
 * - 5564' is the purpose, after ERC-5564. It keeps these keys apart from the
 *   wallet's own BIP-44 accounts (m/44'/...), so the same seed can hold both.
 * - 60' is the SLIP-44 coin type for Ethereum, as the keys are secp256k1 keys
 *   for EVM chains. The meta-address prefix does not change the keys.
 * - {account} is a non-negative integer below 2^31, for separate identities.
 * - Every level is hardened, so leaking the viewing key (or any public key)
 *   reveals nothing about the spending key or other accounts.
 *
 * A wallet restored from the same mnemonic and passphrase derives the same
 * keys, so recovery needs the seed phrase alone. The signature-based
 * derivation in keys.ts stays only for the Mantle prototype.
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { HDKey } from '@scure/bip32'
import { mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist as english } from '@scure/bip39/wordlists/english.js'
import { formatStealthMetaAddress } from './keys'
import type { StealthChainPrefix, StealthKeys } from './types'

/** BIP-32 purpose level for stealth keys (hardened). */
export const STEALTH_KEY_PURPOSE = 5564

/** SLIP-44 coin type for Ethereum, used for every EVM chain (hardened). */
export const STEALTH_KEY_COIN_TYPE = 60

/** Highest account index: BIP-32 hardened indices are below 2^31. */
const MAX_ACCOUNT = 0x7fffffff

/** Options for seed-based stealth key derivation. */
export interface SeedStealthKeyOptions {
  /** Account index, 0 to 2^31 - 1. Defaults to 0. */
  account?: number
  /** Meta-address prefix. Defaults to 'eth'; it does not change the keys. */
  chainPrefix?: StealthChainPrefix
}

/** BIP-32 paths of an account's spending and viewing keys. */
export function stealthKeyPaths(account = 0): { spending: string; viewing: string } {
  if (!Number.isInteger(account) || account < 0 || account > MAX_ACCOUNT) {
    throw new Error('Account must be an integer from 0 to 2^31 - 1')
  }
  const base = `m/${STEALTH_KEY_PURPOSE}'/${STEALTH_KEY_COIN_TYPE}'/${account}'`
  return { spending: `${base}/0'`, viewing: `${base}/1'` }
}

function childPrivateKey(root: HDKey, path: string): Uint8Array {
  const key = root.derive(path).privateKey
  if (!key) throw new Error(`No private key at ${path}`)
  return key
}

/**
 * Derive stealth keys from a BIP-39 seed (the 64-byte output of
 * mnemonic-to-seed).
 *
 * @param seed - BIP-39 seed, 16 to 64 bytes
 * @param options - Account index and meta-address prefix
 * @returns Spending and viewing key pairs and the stealth meta-address
 * @throws Error if the seed length or account index is invalid
 *
 * @example
 * ```ts
 * const keys = deriveStealthKeysFromSeed(mnemonicToSeedSync(mnemonic))
 * console.log(keys.stealthMetaAddress) // st:eth:0x...
 * ```
 */
export function deriveStealthKeysFromSeed(
  seed: Uint8Array,
  options: SeedStealthKeyOptions = {}
): StealthKeys {
  if (!(seed instanceof Uint8Array) || seed.length < 16 || seed.length > 64) {
    throw new Error('Seed must be 16 to 64 bytes')
  }
  const paths = stealthKeyPaths(options.account ?? 0)
  const root = HDKey.fromMasterSeed(seed)

  const spendingPrivateKey = childPrivateKey(root, paths.spending)
  const viewingPrivateKey = childPrivateKey(root, paths.viewing)
  const spendingPublicKey = secp256k1.getPublicKey(spendingPrivateKey, true)
  const viewingPublicKey = secp256k1.getPublicKey(viewingPrivateKey, true)

  return {
    spendingPrivateKey,
    spendingPublicKey,
    viewingPrivateKey,
    viewingPublicKey,
    stealthMetaAddress: formatStealthMetaAddress(
      spendingPublicKey,
      viewingPublicKey,
      options.chainPrefix ?? 'eth'
    ),
  }
}

/**
 * Derive stealth keys from a BIP-39 mnemonic (English wordlist) and optional
 * passphrase.
 *
 * @param mnemonic - BIP-39 mnemonic phrase
 * @param passphrase - Optional BIP-39 passphrase. Defaults to ''.
 * @param options - Account index and meta-address prefix
 * @throws Error if the mnemonic is not a valid English BIP-39 phrase
 */
export function deriveStealthKeysFromMnemonic(
  mnemonic: string,
  passphrase = '',
  options: SeedStealthKeyOptions = {}
): StealthKeys {
  const normalized = mnemonic.trim().split(/\s+/).join(' ')
  if (!validateMnemonic(normalized, english)) {
    throw new Error('Invalid BIP-39 mnemonic')
  }
  return deriveStealthKeysFromSeed(mnemonicToSeedSync(normalized, passphrase), options)
}

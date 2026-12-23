// SPDX-License-Identifier: GPL-3.0-or-later
// The owner's signature that registers a wallet's keys with a vault (EIP-712).
import { type TypedData, recoverAddressTyped, signTyped } from 'micro-eth-signer'
import { uint, toHex } from './bytes.js'
import { type VaultIdentity, bytes32 } from './calls.js'
import { check } from './errors.js'
import { type DeriveOptions, type Registration, deriveKeys, withOwnerKey } from './keys.js'

export interface RegistrationTerms {
  /** Contract that keeps the vault's owner records. */
  readonly keystore: bigint
  /** The owner's current nonce there. */
  readonly nonce: bigint
  /** Block time from which the signature is refused. */
  readonly deadline: bigint
}

const TYPES = {
  Register: [
    { name: 'configId', type: 'bytes32' },
    { name: 'keystore', type: 'address' },
    { name: 'owner', type: 'address' },
    { name: 'nullifyingKeyHash', type: 'uint256' },
    { name: 'authDigest', type: 'uint256' },
    { name: 'viewingKey', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const

const address = (x: bigint): string => '0x' + toHex(uint(x, 20))

/** The message a wallet or the vault hashes. */
export const registrationMessage = (
  vault: VaultIdentity,
  keys: Registration,
  terms: RegistrationTerms
): TypedData<typeof TYPES, 'Register'> => ({
  types: TYPES,
  primaryType: 'Register',
  domain: {
    name: 'Galeon',
    version: '1',
    chainId: vault.chain,
    verifyingContract: address(vault.vault),
  },
  message: {
    configId: bytes32(vault.configId),
    keystore: address(terms.keystore),
    owner: address(keys.owner),
    nullifyingKeyHash: keys.nkh,
    authDigest: keys.auth,
    viewingKey: bytes32(keys.pub),
    nonce: terms.nonce,
    deadline: terms.deadline,
  },
})

/**
 * Signs the registration of the keys `phrase` gives. The owner key exists only during this call.
 */
export async function signRegistration(
  phrase: string,
  vault: VaultIdentity,
  terms: RegistrationTerms,
  options: DeriveOptions = {}
): Promise<{ readonly keys: Registration; readonly signature: string }> {
  const keys = (await deriveKeys(phrase, vault, options)).registration
  const message = registrationMessage(vault, keys, terms)
  const signature = withOwnerKey(phrase, vault, options, (key) => signTyped(message, key))
  check(registrationSigner(vault, keys, terms, signature) === keys.owner, 'signature')
  return { keys, signature }
}

/** The account that made `signature`. It must be the owner. */
export const registrationSigner = (
  vault: VaultIdentity,
  keys: Registration,
  terms: RegistrationTerms,
  signature: string
): bigint => BigInt(recoverAddressTyped(signature, registrationMessage(vault, keys, terms)))

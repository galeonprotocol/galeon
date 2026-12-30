// SPDX-License-Identifier: GPL-3.0-or-later
import { concatBytes, sha256Hex, uint, utf8ToBytes } from './bytes.js'
import { check } from './errors.js'
import { FIELD_BYTES } from './field.js'

/** The deployment a wallet talks to. Passed in, never global. */
export interface VaultConfig {
  /** EVM chain id. */
  readonly chain: bigint
  /** Vault contract address as an integer (20 bytes). */
  readonly vault: bigint
  /** Token address as an integer (20 bytes). */
  readonly token: bigint
  /** Vault version. With the chain and the vault, it selects the owner path and the HKDF salt. */
  readonly version: bigint
}

/** Validates a configuration and returns a frozen copy. */
export function vaultConfig(c: VaultConfig): VaultConfig {
  const isUint = (x: unknown, bits: bigint): boolean =>
    typeof x === 'bigint' && x >= 0n && x < 1n << bits
  check(isUint(c.chain, 256n) && c.chain > 0n, 'config chain')
  check(isUint(c.vault, 160n), 'config vault')
  check(isUint(c.token, 160n), 'config token')
  check(isUint(c.version, 64n) && c.version >= 1n, 'config version')
  return Object.freeze({ chain: c.chain, vault: c.vault, token: c.token, version: c.version })
}

/** Chain and vault, as bound into secrets, envelopes and deposit ids. */
export const domain = (c: VaultConfig): Uint8Array =>
  concatBytes(uint(c.chain, 32), uint(c.vault, 20))

/** Public deposit id of a deposit commitment. */
export const depositId = (c: VaultConfig, cm: bigint): string =>
  sha256Hex(concatBytes(utf8ToBytes('Galeon/D1'), domain(c), uint(cm, FIELD_BYTES)))

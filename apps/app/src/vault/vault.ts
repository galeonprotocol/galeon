// SPDX-License-Identifier: GPL-3.0-or-later
// What the app needs from a vault. The simulated vault implements it now; a contract will later.
import {
  type EventSource,
  type Proof,
  type Registration,
  type VaultConfig,
  type VaultState,
  H,
  WalletError,
} from '@galeon/wallet-core'

/** A withdrawal as it is sent: the proof, where the money goes and the change envelope. */
export interface WithdrawCall {
  readonly proof: Proof
  /** Account that receives `amount`, as an integer (20 bytes). */
  readonly destination: bigint
  readonly amount: bigint
  /** Envelope of the change note, sealed to its owner. */
  readonly envelope: string
}

export interface Receipt {
  readonly tx: string
  readonly height: number
}

export interface Vault extends EventSource {
  readonly config: VaultConfig
  /** Height of the last event and the vault's state there. */
  tip(): Promise<{ readonly height: number; readonly state: VaultState }>
  register(keys: Registration): Promise<Receipt>
  withdraw(call: WithdrawCall): Promise<Receipt>
}

/** Largest account address, plus one. */
export const ADDRESS_LIMIT = 1n << 160n

export function checkAddress(x: bigint): bigint {
  if (x <= 0n || x >= ADDRESS_LIMIT) throw new WalletError('destination')
  return x
}

/**
 * Binds a withdrawal proof to this vault, its destination and its amount, so nobody who relays
 * it can change them. Only for the simulated vault: the contract defines its own encoding.
 */
export const withdrawContext = (c: VaultConfig, destination: bigint, amount: bigint): bigint =>
  H(H(c.chain, c.vault, c.version), checkAddress(destination), amount)

/** Binds a deposit proof to this vault and the account that pays. */
export const depositContext = (c: VaultConfig, funder: bigint, value: bigint): bigint =>
  H(H(c.chain, c.vault, c.version), checkAddress(funder), value, 1n)

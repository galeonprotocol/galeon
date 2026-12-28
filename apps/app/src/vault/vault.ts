// SPDX-License-Identifier: GPL-3.0-or-later
// What the app needs from a vault. The simulated vault implements it now; a contract will later.
import {
  type EventSource,
  type Proof,
  type Registration,
  type VaultConfig,
  type VaultState,
  H,
  MODULUS,
  WalletError,
  digest,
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

/**
 * The vault couldn't be reached. `unanswered` means that a call left, its answer never came and
 * nobody could look up what happened to it, so it may have gone through.
 */
export class ConnectionError extends Error {
  override readonly name = 'ConnectionError'
  constructor(readonly unanswered = false) {
    super(unanswered ? 'no answer' : 'no connection')
  }
}

/** Calls the vault refuses throw a `WalletError`. Without a connection, a `ConnectionError`. */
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

/** Both contexts bind the envelopes too, so whoever relays a call can't swap them for rubbish. */
const bind = (c: VaultConfig, kind: bigint, who: bigint, amount: bigint, envelopes: string[]) => {
  const sealed = BigInt('0x' + digest(envelopes)) % MODULUS
  return H(H(c.chain, c.vault, c.version), checkAddress(who), amount, H(kind, sealed))
}

/**
 * Binds a withdrawal proof to this vault and to everything else in the call. Only for the
 * simulated vault: the contract defines its own encoding.
 */
export const withdrawContext = (
  c: VaultConfig,
  call: Pick<WithdrawCall, 'destination' | 'amount' | 'envelope'>
): bigint => bind(c, 2n, call.destination, call.amount, [call.envelope])

export interface DepositCall {
  readonly proof: Proof
  readonly funder: bigint
  readonly value: bigint
  readonly envelope: string
  readonly aspEnvelope: string
}

/** Binds a deposit proof to this vault, the account that pays and both envelopes. */
export const depositContext = (c: VaultConfig, call: Omit<DepositCall, 'proof'>): bigint =>
  bind(c, 1n, call.funder, call.value, [call.envelope, call.aspEnvelope])

// SPDX-License-Identifier: GPL-3.0-or-later
// What the app needs from a vault, whether it is a deployed contract or the double of the tests.
import {
  type DepositTerms,
  type OwnerCall,
  type Proof,
  type PublicReturnTerms,
  type Registration,
  type RegistrationTerms,
  type SignedCall,
  type VaultIdentity,
  type VaultState,
  type WalletEvent,
  type WithdrawTerms,
  WalletError,
} from '@galeon/wallet-core'

/** A withdrawal as it is sent. The vault builds everything else the proof is bound to. */
export interface WithdrawCall {
  readonly proof: Proof
  /** Account that receives `amount`, as an integer (20 bytes). */
  readonly destination: bigint
  readonly amount: bigint
  /** Block time from which the vault refuses the call. */
  readonly deadline: bigint
  /** Envelope of the change note, sealed to its owner. */
  readonly envelope: string
}

/** A public return as it is sent. The vault pays the owner in the terms, and nobody else. */
export interface ReturnCall {
  readonly nullifier: bigint
  readonly terms: PublicReturnTerms
  readonly proof: Proof
}
/** Signs a transaction to the vault from the owner's account, which pays the gas. */
export type SignOwnerCall = (call: OwnerCall) => SignedCall

export interface DepositCall extends DepositTerms {
  readonly proof: Proof
}

/** The keys a wallet registers, with the owner's signature. */
export interface SignedRegistration {
  readonly keys: Registration
  readonly signature: string
}
export type SignKeys = (terms: RegistrationTerms) => Promise<SignedRegistration>

export interface Receipt {
  readonly tx: string
  readonly height: number
}

/** Everything the vault published, and its own account of where that leaves it. */
export interface VaultHistory {
  readonly log: readonly WalletEvent[]
  readonly state: VaultState
  /** Block time now, to set deadlines with. */
  readonly time: bigint
  /**
   * Block time of the block `log` ends at. It is older than `time` when the app waits for settled
   * blocks, or when a node is behind. What isn't in `log` can only have happened after it.
   */
  readonly asOf: bigint
  /** The last block that can't change any more. `log` has everything up to it. */
  readonly settled: { readonly height: number; readonly time: bigint }
}

/**
 * The vault couldn't be reached. `unanswered` means that a call left, its answer never came and
 * nobody could look up what happened to it, so it may have gone through.
 */
export class ConnectionError extends Error {
  override readonly name = 'ConnectionError'
  constructor(
    readonly unanswered = false,
    /** The transaction that may have gone through, if its hash is known. */
    readonly tx?: string
  ) {
    super(unanswered ? 'no answer' : 'no connection')
  }
}

/** The service that sends the calls has paid for all it can today. An earlier copy may still land. */
export class DailyLimitError extends ConnectionError {
  constructor() {
    super(true)
  }
}

/**
 * The call went out, and the transaction that was said to carry it failed. The call itself could
 * still land, in another transaction, until its deadline.
 */
export class RevertedError extends WalletError {}

/**
 * Whether `err` promises that the call never left. Only then may the app say that nothing was sent.
 */
export function neverSent(err: unknown): boolean {
  if (err instanceof ConnectionError) return !err.unanswered
  return err instanceof NotSent || (err instanceof WalletError && !(err instanceof RevertedError))
}

/** Calls the vault refuses throw a `WalletError`. Without a connection, a `ConnectionError`. */
export interface Vault {
  readonly identity: VaultIdentity
  history(): Promise<VaultHistory>
  /** Registers the keys of `owner`, which signs what the vault asks for. */
  register(owner: bigint, sign: SignKeys): Promise<Receipt>
  withdraw(call: WithdrawCall): Promise<Receipt>
  /** Takes a whole note to its owner, in the open. */
  publicReturn(call: ReturnCall, sign: SignOwnerCall): Promise<Receipt>
  /**
   * The viewing key the vault has for `owner` right now. It is only good to look up one's own,
   * because nothing else checks it. Whoever pays uses `payeeKey`.
   */
  viewingKey(owner: bigint): Promise<string | undefined>
  /** What an account has to pay the network with, in wei. */
  ether(account: bigint): Promise<bigint>
}

/** What an organisation needs besides. */
export interface PayingVault extends Vault {
  /**
   * The viewing key to seal a payment to. The vault's record and its last event for `owner` have
   * to agree: with a wrong key the person could never find the money.
   */
  payeeKey(owner: bigint): Promise<string | undefined>
  deposit(call: DepositCall): Promise<Receipt>
}

/** The sender turned the call down, and nothing went out. `code` says why. */
export class NotSent extends Error {
  override readonly name = 'NotSent'
  constructor(readonly code: string) {
    super(`not sent: ${code}`)
  }
}

/** Largest account address, plus one. */
export const ADDRESS_LIMIT = 1n << 160n

export function checkAddress(x: bigint): bigint {
  if (x <= 0n || x >= ADDRESS_LIMIT) throw new WalletError('destination')
  return x
}

/** No fee, no adapter and no quote: the first vault accepts nothing else for the last two. */
export const withdrawTerms = (call: Omit<WithdrawCall, 'proof'>): WithdrawTerms => ({
  shape: [1, 1],
  destination: checkAddress(call.destination),
  amountOut: call.amount,
  fee: 0n,
  feeRecipient: 0n,
  adapter: 0n,
  quoteId: '00'.repeat(32),
  deadline: call.deadline,
  envelopes: [call.envelope],
})

// SPDX-License-Identifier: GPL-3.0-or-later
// Public records a wallet reads. Neutral shapes: no contract ABI and no RPC.

/** Where an event sits on chain. `tx` and `blockHash` are 32 bytes in hex. */
export interface EventPosition {
  readonly height: number
  readonly tx: string
  readonly index: number
  readonly blockHash: string
  /** Block timestamp. Output leaves carry it into the state tree. */
  readonly time: bigint
  /** Only finalized events are accepted. */
  readonly final: boolean
  readonly chain: bigint
  readonly vault: bigint
  readonly version: bigint
}

/** A new state tree leaf. */
export interface OutputLeaf {
  readonly cm: bigint
  readonly time: bigint
  readonly leaf: number
}

export interface KeyEvent extends EventPosition {
  readonly kind: 'key'
  readonly owner: bigint
  readonly auth: bigint
  readonly nkh: bigint
  readonly pub: string
}

/** A public transfer into an address, used as the source of a deposit. */
export interface ReceiptEvent extends EventPosition {
  readonly kind: 'receipt'
  readonly from: bigint
  readonly to: bigint
  readonly token: bigint
  readonly amount: bigint
}

export interface DepositEvent extends EventPosition {
  readonly kind: 'deposit'
  /**
   * Account that paid for the deposit and authorised this commitment. Someone else, such as
   * a relayer, may have submitted the transaction.
   */
  readonly funder: bigint
  readonly token: bigint
  readonly value: bigint
  readonly context?: bigint
  readonly outputs: readonly OutputLeaf[]
  readonly envelopes: readonly string[]
  readonly aspEnvelope: string
  /**
   * Public signals of the proof, as decimal strings, with its `context`. Both are missing when
   * the event was read from a vault, whose events don't repeat them: it checked the proof.
   */
  readonly publicSignals?: readonly string[]
}

export type TransactShape = 'transact_1x1' | 'transact_1x5'

export interface TransactEvent extends EventPosition {
  readonly kind: TransactShape
  readonly nullifier: bigint
  readonly amountOut: bigint
  readonly context?: bigint
  readonly outputs: readonly OutputLeaf[]
  readonly envelopes: readonly string[]
  /** As in a deposit. */
  readonly publicSignals?: readonly string[]
}

/** A label admitted to the association set. `leaf` is `H(label)`. */
export interface AdmitEvent extends EventPosition {
  readonly kind: 'admit'
  readonly leaf: bigint
}

/** A note taken out in the open by its owner. It makes no new note. */
export interface ExitEvent extends EventPosition {
  readonly kind: 'exit'
  readonly nullifier: bigint
}

export type OperationEvent = DepositEvent | TransactEvent
export type WalletEvent =
  KeyEvent | ReceiptEvent | DepositEvent | TransactEvent | ExitEvent | AdmitEvent

/** Reads finalized events of one vault, oldest first, heights `from..to` inclusive. */
export interface EventSource {
  read(from: number, to: number): Promise<readonly WalletEvent[]>
}

/** Event source over an array. For tests and fixtures. */
export class MemoryEventSource implements EventSource {
  readonly #events: WalletEvent[]

  constructor(events: readonly WalletEvent[] = []) {
    this.#events = [...events]
  }

  push(...events: WalletEvent[]): void {
    this.#events.push(...events)
  }

  async read(from: number, to: number): Promise<readonly WalletEvent[]> {
    return this.#events.filter((e) => e.height >= from && e.height <= to)
  }
}

export const isOperation = (e: WalletEvent): e is OperationEvent =>
  e.kind === 'deposit' || e.kind === 'transact_1x1' || e.kind === 'transact_1x5'
export const isSpend = (e: WalletEvent): e is TransactEvent =>
  e.kind === 'transact_1x1' || e.kind === 'transact_1x5'

export const operations = (log: readonly WalletEvent[]): OperationEvent[] => log.filter(isOperation)
export const spends = (log: readonly WalletEvent[]): TransactEvent[] => log.filter(isSpend)
/** Nullifier of every spent note, in order, whether by a transaction or by a public exit. */
export const spentNullifiers = (log: readonly WalletEvent[]): bigint[] =>
  log.flatMap((e) => (isSpend(e) || e.kind === 'exit' ? [e.nullifier] : []))
export const outputLeaves = (log: readonly WalletEvent[]): OutputLeaf[] =>
  operations(log).flatMap((e) => e.outputs)

/**
 * Latest key record of each owner, in order of first registration. Whoever pays an owner reads the
 * viewing key from the vault.
 */
export function latestKeys(log: readonly WalletEvent[]): KeyEvent[] {
  const map = new Map<bigint, KeyEvent>()
  for (const e of log) if (e.kind === 'key') map.set(e.owner, e)
  return [...map.values()]
}

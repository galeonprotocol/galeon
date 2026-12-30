// SPDX-License-Identifier: GPL-3.0-or-later
// How the vault contract's calls, events and errors look to the app. The contract's exported ABI
// will implement `VaultBinding`; nothing else in the app knows how they are encoded.
import type { Proof, Registration, RegistrationTerms, WithdrawTerms } from '@galeon/wallet-core'
import type { DepositCall } from '../vault/vault.js'
import type { RawLog } from './rpc.js'

export interface TreeSummary {
  readonly root: bigint
  readonly size: number
}

/** The vault's own account of itself, all read at one block. Hashes are hex without `0x`. */
export interface Summary {
  readonly state: TreeSummary
  readonly keystore: TreeSummary
  readonly approved: TreeSummary
  readonly spentCount: number
  readonly spentHash: string
  readonly deliveredHash: string
}

/** What the vault keeps about an owner. `undefined` keys mean the owner isn't registered. */
export interface OwnerRecord {
  readonly keys?: Omit<Registration, 'owner'>
  readonly nonce: bigint
}

/** The events the app reads. Envelopes and keys are hex without `0x`. */
export type VaultLog =
  | {
      readonly kind: 'note'
      readonly leaf: number
      readonly commitment: bigint
      readonly time: bigint
      readonly envelope: string
    }
  | {
      readonly kind: 'deposit'
      readonly commitment: bigint
      readonly funder: bigint
      readonly value: bigint
      readonly aspEnvelope: string
    }
  | {
      readonly kind: 'withdrawal'
      readonly nullifiers: readonly bigint[]
      readonly amountOut: bigint
    }
  /** A public exit: the owner took a note out in the open. */
  | { readonly kind: 'exit'; readonly nullifier: bigint }
  | { readonly kind: 'keys'; readonly keys: Registration }

export interface RegisterArgs extends RegistrationTerms {
  readonly keys: Registration
  readonly signature: string
}

export interface WithdrawArgs extends WithdrawTerms {
  readonly proof: Proof
}

/** Every function in `T`, by name. The type checker asks for the ones that are missing here. */
type Functions<T> = {
  readonly [K in keyof T]: T[K] extends (...args: never[]) => unknown ? 'function' : Functions<T[K]>
}
const FUNCTIONS: Functions<VaultBinding> = {
  summary: { encode: 'function', decode: 'function' },
  owner: { encode: 'function', decode: 'function' },
  encodeRegister: 'function',
  encodeWithdraw: 'function',
  encodeDeposit: 'function',
  encodeApprovals: 'function',
  decodeLog: 'function',
  reason: 'function',
}

/** The first function that `binding` lacks, such as `summary.encode`. */
export function missingIn(binding: unknown, wanted: object = FUNCTIONS): string | undefined {
  const has = (binding ?? {}) as Record<string, unknown>
  for (const [name, kind] of Object.entries(wanted)) {
    if (typeof kind === 'string') {
      if (typeof has[name] !== kind) return name
      continue
    }
    const inner = missingIn(has[name], kind)
    if (inner) return `${name}.${inner}`
  }
  return undefined
}

/** Encodes calls and decodes answers. Pure: it sends nothing. Data is hex with `0x`. */
export interface VaultBinding {
  summary: { encode(): string; decode(data: string): Summary }
  owner: { encode(owner: bigint): string; decode(data: string): OwnerRecord }
  encodeRegister(args: RegisterArgs): string
  encodeWithdraw(args: WithdrawArgs): string
  encodeDeposit(args: DepositCall): string
  /** The root of the approved payments and how many there are. */
  encodeApprovals(approved: TreeSummary): string
  /** `undefined` for an event the app has no use for. */
  decodeLog(log: RawLog): VaultLog | undefined
  /** The reason behind a refusal, in the app's words: `old root`, `spent`, `deadline`… */
  reason(error: string): string
}

// SPDX-License-Identifier: GPL-3.0-or-later
// How the vault contract's calls, events and errors look to the app. `galeon-vault.ts` implements
// `VaultBinding` from the exported ABI; nothing else in the app knows how they are encoded.
import type { Proof, Registration, RegistrationTerms, WithdrawTerms } from '@galeon/wallet-core'
import type { DepositCall, ReturnCall } from '../vault/vault.js'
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

/**
 * What the vault says about itself. A script compares it with the network file. All of it is fixed
 * when the vault is deployed, except the approvals key, which can change.
 */
export interface VaultSettings {
  readonly token: bigint
  readonly keystore: bigint
  readonly version: bigint
  /** Hex without `0x`, like the key. */
  readonly configId: string
  readonly deploymentBlock: number
  /** Key that deposits seal their approval envelope to. */
  readonly approvalsKey: string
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

/** Every part of `T`, by name. The type checker asks for the ones that are missing here. */
type Parts<T> = {
  readonly [K in keyof T]: T[K] extends (...args: never[]) => unknown
    ? 'function'
    : T[K] extends readonly unknown[]
      ? 'list'
      : Parts<T[K]>
}
const READ = { encode: 'function', decode: 'function' } as const
const PARTS: Parts<VaultBinding> = {
  settings: {
    ...{ token: READ, keystore: READ, version: READ, configId: READ },
    ...{ deploymentBlock: READ, approvalsKey: READ },
  },
  release: { known: 'list', ...READ },
  summary: READ,
  owner: READ,
  encodeRegister: 'function',
  encodeWithdraw: 'function',
  encodeDeposit: 'function',
  encodePublicReturn: 'function',
  encodeApprovals: 'function',
  decodeLog: 'function',
  reason: 'function',
}

/** The first part that `binding` lacks, such as `summary.encode`. A list can't be empty. */
export function missingIn(binding: unknown, wanted: object = PARTS): string | undefined {
  const has = (binding ?? {}) as Record<string, unknown>
  for (const [name, kind] of Object.entries(wanted)) {
    if (typeof kind === 'string') {
      const part = has[name]
      if (kind === 'list' ? !Array.isArray(part) || !part.length : typeof part !== kind) return name
      continue
    }
    const inner = missingIn(has[name], kind)
    if (inner) return `${name}.${inner}`
  }
  return undefined
}

/** Encodes calls and decodes answers. Pure: it sends nothing. Data is hex with `0x`. */
export interface VaultBinding {
  settings: {
    readonly [K in keyof VaultSettings]: {
      encode(): string
      decode(data: string): VaultSettings[K]
    }
  }
  /** The number of the code that runs at the vault now, and the ones this app was made for. */
  release: { readonly known: readonly bigint[]; encode(): string; decode(data: string): bigint }
  summary: { encode(): string; decode(data: string): Summary }
  owner: { encode(owner: bigint): string; decode(data: string): OwnerRecord }
  encodeRegister(args: RegisterArgs): string
  encodeWithdraw(args: WithdrawArgs): string
  encodeDeposit(args: DepositCall): string
  /** Without a signature: the vault takes it only from the owner's own account. */
  encodePublicReturn(args: ReturnCall): string
  /** The root of the approved payments and how many there are. */
  encodeApprovals(approved: TreeSummary): string
  /** `undefined` for an event the app has no use for. */
  decodeLog(log: RawLog): VaultLog | undefined
  /** The reason behind a refusal, in the app's words: `old root`, `spent`, `deadline`… */
  reason(error: string): string
}

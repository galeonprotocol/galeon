// SPDX-License-Identifier: GPL-3.0-or-later
import { depositId } from './config.js'
import { check } from './errors.js'
import { H } from './field.js'
import type { WalletKeys } from './keys.js'

/** Public event that funded a deposit, or {@link NO_SOURCE}. `tx` is 32 bytes in hex. */
export interface NoteSource {
  readonly tx: string
  readonly index: number
}

export const NO_SOURCE: NoteSource = Object.freeze({ tx: '00'.repeat(32), index: 0 })

/** A private note as the wallet keeps it. */
export interface Note {
  readonly owner: bigint
  readonly secret: bigint
  readonly token: bigint
  readonly value: bigint
  readonly label: bigint
  /** Precommitment of the deposit this note descends from. */
  readonly origin: bigint
  /** Deposit id (hex) of that deposit. */
  readonly id: string
  readonly source: NoteSource
  /** Commitment of the note this one is change of, or 0. */
  readonly parent: bigint
}

type Opening = Pick<Note, 'owner' | 'secret' | 'token' | 'value'>

export const noteAddressHash = (n: Pick<Note, 'owner' | 'secret'>): bigint => H(n.owner, n.secret)
export const precommitment = (n: Opening): bigint => H(noteAddressHash(n), n.token, n.value, 0n)
export const commitment = (n: Opening & Pick<Note, 'label'>): bigint => H(precommitment(n), n.label)
export const nullifier = (nk: bigint, cm: bigint): bigint => H(nk, cm)
export const sameSource = (a: NoteSource, b: NoteSource): boolean =>
  a.tx === b.tx && a.index === b.index

/** Deposit note, plus the deposit secret the deposit circuit takes. */
export interface DepositPlan {
  readonly note: Note
  readonly depositSecret: bigint
  readonly commitment: bigint
}

/** Builds the `counter`-th deposit of `value` for `keys`. */
export function planDeposit(
  keys: WalletKeys,
  value: bigint,
  counter: bigint,
  source: NoteSource = NO_SOURCE
): DepositPlan {
  const c = keys.config
  const base = { owner: keys.owner, secret: keys.secret('SELF', counter), token: c.token, value }
  const origin = precommitment(base)
  const depositSecret = keys.secret('DEPOSIT', counter)
  const label = H(origin, depositSecret)
  const cm = commitment({ ...base, label })
  const note = { ...base, label, origin, id: depositId(c, cm), source, parent: 0n }
  return { note, depositSecret, commitment: cm }
}

/** Payload sealed to the association set provider for a deposit. */
export function aspPayload(plan: DepositPlan): Note {
  const n = plan.note
  return { ...n, secret: plan.depositSecret, parent: noteAddressHash(n) }
}

export interface Payout {
  readonly owner: bigint
  readonly value: bigint
}

/**
 * Output notes of spending `input`. A payout to the spender is change: it keeps the source
 * and links to the input. Other payouts start a new history.
 */
export function planOutputs(
  keys: WalletKeys,
  input: Note,
  payouts: readonly Payout[],
  secretOf?: (i: number) => bigint
): Note[] {
  check(payouts.length > 0, 'output count')
  const cm = commitment(input)
  const nf = nullifier(keys.nk, cm)
  const total = payouts.reduce((sum, p) => sum + p.value, 0n)
  check(total <= input.value && payouts.every((p) => p.value >= 0n), 'value')
  return payouts.map((p, i) => {
    const self = p.owner === keys.owner
    const secret = secretOf ? secretOf(i) : keys.secret('NOTE', nf, BigInt(i))
    const parent = self ? cm : 0n
    const source = self ? input.source : NO_SOURCE
    return { ...input, owner: p.owner, value: p.value, secret, parent, source }
  })
}

/** Commitment and nullifier of a note owned by `keys`. */
export function noteIds(keys: WalletKeys, n: Note): { commitment: bigint; nullifier: bigint } {
  const cm = commitment(n)
  return { commitment: cm, nullifier: nullifier(keys.nk, cm) }
}

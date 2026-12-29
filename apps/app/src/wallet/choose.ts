// SPDX-License-Identifier: GPL-3.0-or-later
// Which notes pay for a withdrawal. The circuit spends one note at a time, so an amount that no
// single note covers takes several withdrawals.
import { WalletError } from '@galeon/wallet-core'
import type { Held } from './wallet-session.js'

/** One withdrawal: a note, named by its nullifier, and what to take from it. */
export interface Part {
  readonly nullifier: bigint
  readonly amount: bigint
}

/** What choosing needs to know about a note. */
export type Choice = Pick<Held, 'nullifier' | 'approved' | 'small'> & {
  readonly note: { readonly value: bigint }
  /** It went out in public, and nobody knows whether it arrived. */
  readonly returning?: boolean
}

export type Amount = bigint | 'all'

const total = (held: readonly Choice[]): bigint => held.reduce((sum, h) => sum + h.note.value, 0n)

/**
 * The smallest note that covers `amount`, or else the fewest, largest first. Small payments stay
 * out unless `withSmall`, which the person has to ask for.
 */
export function choose(
  held: readonly Choice[],
  amount: Amount,
  withSmall = false
): readonly Part[] {
  const approved = held
    .filter((h) => h.approved)
    .sort((a, b) => (a.note.value > b.note.value ? -1 : a.note.value < b.note.value ? 1 : 0))
  const waiting = () =>
    new WalletError(held.some((h) => h.returning) ? 'returning' : 'waiting for approval')
  const ready = approved.filter((h) => withSmall || !h.small)
  if (amount === 'all') {
    if (!approved.length) throw held.length ? waiting() : new WalletError('balance')
    if (!ready.length) throw new WalletError('only small payments')
    return ready.map((h) => ({ nullifier: h.nullifier, amount: h.note.value }))
  }
  if (amount <= 0n) throw new WalletError('amount')
  if (amount > total(held)) throw new WalletError('balance')
  if (amount > total(approved)) throw waiting()
  if (!ready.length) throw new WalletError('only small payments')
  if (amount > total(ready)) throw new WalletError('needs small payments')
  const single = ready.findLast((h) => h.note.value >= amount)
  if (single) return [{ nullifier: single.nullifier, amount }]
  const parts: Part[] = []
  let left = amount
  for (const h of ready) {
    if (left === 0n) break
    const take = h.note.value < left ? h.note.value : left
    parts.push({ nullifier: h.nullifier, amount: take })
    left -= take
  }
  return parts
}

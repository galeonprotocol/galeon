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

type Choice = Pick<Held, 'nullifier' | 'approved' | 'small'> & {
  readonly note: { readonly value: bigint }
}

/** `all` leaves small payments out. */
export type Amount = bigint | 'all' | 'all and small'

const total = (held: readonly Choice[]): bigint => held.reduce((sum, h) => sum + h.note.value, 0n)

/** The smallest note that covers `amount`, or else the fewest, largest first. */
export function choose(held: readonly Choice[], amount: Amount): readonly Part[] {
  const ready = held
    .filter((h) => h.approved)
    .sort((a, b) => (a.note.value > b.note.value ? -1 : a.note.value < b.note.value ? 1 : 0))
  if (typeof amount === 'string') {
    if (!ready.length) throw new WalletError(held.length ? 'waiting for approval' : 'balance')
    const chosen = ready.filter((h) => !h.small || amount === 'all and small')
    if (!chosen.length) throw new WalletError('only small payments')
    return chosen.map((h) => ({ nullifier: h.nullifier, amount: h.note.value }))
  }
  if (amount <= 0n) throw new WalletError('amount')
  if (amount > total(held)) throw new WalletError('balance')
  if (amount > total(ready)) throw new WalletError('waiting for approval')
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

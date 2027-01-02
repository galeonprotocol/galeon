// SPDX-License-Identifier: GPL-3.0-or-later
// What other people could work out from a send. Everything here is counted on the device, from the
// public history the wallet already downloaded to read its balance. It asks nobody anything,
// because a question about one amount or one address would tell a server what the person is about
// to do.
import type { WalletEvent } from '@galeon/wallet-core'

/**
 * The most other payments that could be the one behind a send, or `undefined` if the history
 * doesn't say. `transfers` are the amounts it goes out in, each from a single payment.
 *
 * Everyone sees the amount of a payment that arrives and of a transfer that leaves. So a payment can
 * only be behind a transfer if it was at least as big, also when the transfer uses what was left of
 * it. It must be approved too, but the history doesn't say which ones are, only how many. The
 * smaller of both counts is the most there can be, and one of them is the payment itself. With
 * several transfers, the biggest one has the fewest payments behind it, and that count is given.
 *
 * It is a ceiling and never a promise. The real number can't be higher and is usually lower, and this
 * can't say by how much:
 * - It counts payments and not people. Many can be for one person, also for this one.
 * - It counts payments that already left, in the open or in full.
 * - Time, amounts that match and addresses that repeat rule out more. `clues` finds some of that.
 * - Whoever made some of those payments can leave them out.
 * - On a test network the payments are tests, so the count protects nobody, whatever it says.
 */
export function othersBehind(
  log: readonly WalletEvent[],
  transfers: readonly bigint[]
): number | undefined {
  if (!transfers.length) return undefined
  const biggest = transfers.reduce((a, b) => (a > b ? a : b))
  const enough = log.filter((e) => e.kind === 'deposit' && e.value >= biggest).length
  const approved = new Set(log.flatMap((e) => (e.kind === 'admit' ? [e.leaf] : []))).size
  const most = Math.min(enough, approved)
  // The payment behind it should be in there. If it isn't, the history is missing something.
  return most > 0 ? most - 1 : undefined
}

/**
 * What ties a send to a payment: its amount is the same as a payment received (`same`), or one of
 * its transfers is (`part`), or it is all the money when there was only one payment (`everything`),
 * because then what leaves adds up to it.
 */
export type Clue = 'same' | 'part' | 'everything'

export interface Money {
  readonly balance: bigint
  /** Every payment the wallet received, also those already spent. */
  readonly payments: readonly { readonly value: bigint }[]
}

export function clues({ balance, payments }: Money, transfers: readonly bigint[]): readonly Clue[] {
  const amount = transfers.reduce((sum, x) => sum + x, 0n)
  const found: Clue[] = []
  const received = (x: bigint) => payments.some((p) => p.value === x)
  // Transfers to one address can be added up, so the whole amount counts too.
  if (received(amount)) found.push('same')
  else if (transfers.some(received)) found.push('part')
  if (amount > 0n && payments.length === 1 && amount === balance) found.push('everything')
  return found
}

const USDC = 1_000_000n

/** The biggest of 1, 2, 5, 10, 20, 50… USDC below an amount. */
function roundBelow(amount: bigint): bigint | undefined {
  let best: bigint | undefined
  for (let unit = USDC; unit < amount; unit *= 10n)
    for (const times of [1n, 2n, 5n]) if (times * unit < amount) best = times * unit
  return best
}

/**
 * A round amount to send instead, only if it helps: more payments could be behind it, and it gives
 * no clue of its own. `split` says in which transfers an amount would go out, because that is what
 * others see and what the count goes by.
 */
export function roundAmount(
  log: readonly WalletEvent[],
  money: Money,
  transfers: readonly bigint[],
  split: (amount: bigint) => readonly bigint[]
): bigint | undefined {
  const now = othersBehind(log, transfers)
  const round = roundBelow(transfers.reduce((sum, x) => sum + x, 0n))
  if (now === undefined || round === undefined) return undefined
  const instead = split(round)
  const then = othersBehind(log, instead)
  const helps = then !== undefined && then > now && !clues(money, instead).length
  return helps ? round : undefined
}

/**
 * Whether an address is a registered Galeon account. The app can't move ordinary transfers out of
 * those yet, so money sent there would be stuck.
 */
export const isAccount = (log: readonly WalletEvent[], address: bigint): boolean =>
  log.some((e) => e.kind === 'key' && e.owner === address)

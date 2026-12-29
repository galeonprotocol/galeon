// SPDX-License-Identifier: GPL-3.0-or-later
// One withdrawal from start to finish, for all or part of the money. It can stop on a problem
// and carry on later from the same place, without paying anything twice.
import { WalletError } from '@galeon/wallet-core'
import { ConnectionError, neverSent } from '../vault/vault.js'
import type { Amount, Part } from './choose.js'
import type { PreparedWithdrawal, WalletSession } from './wallet-session.js'

export interface Progress {
  /** `prepare again` when the vault changed while the proof was being made. */
  readonly step: 'prepare' | 'prepare again' | 'send'
  /** Which part this is, from 1. Most withdrawals have one. */
  readonly part: number
  readonly parts: number
}

/** Refusals that a new proof solves. */
const STALE = new Set(['old root', 'deadline'])
const isStale = (err: unknown): boolean => err instanceof WalletError && STALE.has(err.reason)

/** Times it looks again at the parts it already paid before it gives up on a chain that moves. */
const MOST_PASSES = 3

/** One part, and how far it got. */
interface Payment {
  readonly part: Part
  readonly number: number
  /** Kept when sending fails, so that it goes out again and not anew. */
  prepared?: PreparedWithdrawal
  /**
   * The first send of this part whose answer was lost. It can still land, so until the vault shows
   * what became of it, nothing else may be said or sent but this same note again. Later proofs pay
   * the same and keep its deadline, so it stands for all of them.
   */
  lost?: PreparedWithdrawal
  /** What the vault showed. The chain can still drop its block. */
  done?: PreparedWithdrawal
}

export class Withdrawal {
  readonly #wallet: WalletSession
  readonly #payments: readonly Payment[]
  readonly #destination: bigint

  private constructor(wallet: WalletSession, parts: readonly Part[], destination: bigint) {
    this.#wallet = wallet
    this.#payments = parts.map((part, i) => ({ part, number: i + 1 }))
    this.#destination = destination
  }

  static async plan(
    wallet: WalletSession,
    amount: Amount,
    destination: bigint,
    withSmall = false
  ): Promise<Withdrawal> {
    return new Withdrawal(wallet, await wallet.plan(amount, withSmall), destination)
  }

  get amount(): bigint {
    return sum(this.#payments)
  }

  /** What the vault has confirmed so far. */
  get sent(): bigint {
    return sum(this.#payments.filter((p) => p.done))
  }

  /** Runs what is left. Throws if it has to stop; calling it again carries on from there. */
  async run(report: (progress: Progress) => void): Promise<void> {
    const parts = this.#payments.length
    for (let pass = 0; pass < MOST_PASSES; pass++) {
      try {
        for (const payment of this.#payments) {
          const at = { part: payment.number, parts }
          if (!payment.done) await this.#pay(payment, (step) => report({ step, ...at }))
        }
      } catch (err) {
        // Without an answer, what the vault showed before stands.
        await this.#recheck().catch(() => {})
        throw this.#payments.some((p) => p.lost) ? new ConnectionError(true) : err
      }
      // The only part was seen a moment ago. With more, a block of an earlier one may be gone.
      if (parts === 1 || (await this.#recheck())) return
    }
    throw new ConnectionError(true)
  }

  /**
   * Whether the vault still shows every part that was done. One that it dropped can land again, so
   * from then on it counts as sent without an answer.
   */
  async #recheck(): Promise<boolean> {
    const done = this.#payments.flatMap(({ done }) => (done ? [done] : []))
    const kept = await this.#wallet.kept(done).catch(() => {
      throw new ConnectionError(true)
    })
    for (const payment of this.#payments) {
      if (!payment.done || kept.has(payment.done)) continue
      payment.prepared = payment.lost = payment.done
      payment.done = undefined
    }
    return kept.size === done.length
  }

  /**
   * Pays one part. Once an answer is lost only the vault can settle it, so that comes first and
   * last. If its time passed, this stops: whoever sends again has to know that nothing went out.
   */
  async #pay(payment: Payment, report: (step: Progress['step']) => void): Promise<void> {
    if (await this.#settle(payment)) return
    try {
      await this.#attempt(payment, report)
    } catch (err) {
      if (await this.#settle(payment)) return
      throw payment.lost ? new ConnectionError(true) : err
    }
  }

  /** True if a lost send landed after all. Throws once it can't. Otherwise it is still open. */
  async #settle(payment: Payment): Promise<boolean> {
    const { lost } = payment
    if (!lost) return false
    const outcome = await this.#wallet.outcome(lost).catch(() => 'open' as const)
    if (outcome === 'open') return false
    payment.lost = undefined
    payment.prepared = undefined
    if (typeof outcome !== 'object') throw new WalletError(outcome)
    payment.done = lost
    return true
  }

  /**
   * Proves and sends. Proving reads the vault first, and stops if this note was spent. A stale
   * proof is made again once, by itself, and always with the same note: the vault takes a note
   * once, however many proofs spend it.
   */
  async #attempt(payment: Payment, report: (step: Progress['step']) => void): Promise<void> {
    for (let again = false; ; again = true) {
      if (!payment.prepared) {
        report(again ? 'prepare again' : 'prepare')
        payment.prepared = await this.#wallet.prove(
          payment.part,
          this.#destination,
          payment.lost?.call.deadline
        )
      }
      report('send')
      try {
        await this.#wallet.send(payment.prepared)
        payment.done = payment.prepared
        payment.prepared = undefined
        payment.lost = undefined
        return
      } catch (err) {
        if (!neverSent(err)) payment.lost ??= payment.prepared
        if (!isStale(err)) throw err
        // The vault refused this proof and always will. An earlier send may still have landed.
        payment.prepared = undefined
        if (again) throw err
      }
    }
  }
}

const sum = (payments: readonly Payment[]): bigint =>
  payments.reduce((total, { part }) => total + part.amount, 0n)

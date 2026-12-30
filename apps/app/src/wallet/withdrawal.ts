// SPDX-License-Identifier: GPL-3.0-or-later
// One withdrawal from start to finish, for all or part of the money, or one public return. It can
// stop on a problem and carry on later from the same place, without paying anything twice.
import { WalletError } from '@galeon/wallet-core'
import { ConnectionError, DailyLimitError, neverSent } from '../vault/vault.js'
import type { Amount, Part } from './choose.js'
import { type Prepared, type WalletSession, deadlineOf } from './wallet-session.js'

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
  prepared?: Prepared
  /**
   * The first send of this part whose answer was lost. It can still land, so until the vault shows
   * what became of it, nothing else may be said or sent but this same note again. Later proofs pay
   * the same and keep its deadline, so it stands for all of them.
   */
  lost?: Prepared
  /** What the vault showed. The chain can still drop its block. */
  done?: Prepared
  /** Why a lost send can't land any more, until the person has been told. */
  ended?: 'expired' | 'spent'
}

/** Makes the proof of one part. `until` is the deadline of an earlier send that is still open. */
type Prove = (part: Part, until?: bigint) => Promise<Prepared>

export class Withdrawal {
  readonly #wallet: WalletSession
  readonly #payments: readonly Payment[]
  readonly #prove: Prove
  /**
   * Sending it again can do no harm, so nobody has to wait for a lost answer, and the reason it
   * stopped is the last one.
   */
  #repeatable = false
  #unchecked = false
  #limited = false

  private constructor(wallet: WalletSession, parts: readonly Part[], prove: Prove) {
    this.#wallet = wallet
    this.#payments = parts.map((part, i) => ({ part, number: i + 1 }))
    this.#prove = prove
  }

  static async plan(
    wallet: WalletSession,
    amount: Amount,
    destination: bigint,
    withSmall = false
  ): Promise<Withdrawal> {
    const parts = await wallet.plan(amount, withSmall)
    return new Withdrawal(wallet, parts, (part, until) => wallet.prove(part, destination, until))
  }

  /** Takes one whole note to the owner's own address, in the open. */
  static publicReturn(wallet: WalletSession, note: Part): Withdrawal {
    const run = new Withdrawal(wallet, [note], (part) => wallet.proveReturn(part))
    run.#repeatable = true
    return run
  }

  get amount(): bigint {
    return sum(this.#payments)
  }

  /** What the vault has confirmed so far. */
  get sent(): bigint {
    return sum(this.#payments.filter((p) => p.done))
  }

  /** Whether the last look at what is in `sent` failed, so the chain may have dropped some of it. */
  get unchecked(): boolean {
    return this.#unchecked && this.sent > 0n
  }

  /** Whether it stopped because the service that sends the calls reached its limit for the day. */
  get limited(): boolean {
    return this.#limited
  }

  /** Runs what is left. Throws if it has to stop; calling it again carries on from there. */
  async run(report: (progress: Progress) => void): Promise<void> {
    const parts = this.#payments.length
    this.#limited = false
    for (let pass = 0; pass < MOST_PASSES; pass++) {
      await this.#settle()
      try {
        for (const payment of this.#payments) {
          if (payment.done || payment.ended) continue
          // After one that can't land any more, only those that still can go out again. The person
          // has to know that it didn't go through before anything new is sent.
          if (!payment.lost && this.#payments.some((p) => p.ended)) continue
          const at = { part: payment.number, parts }
          await this.#pay(payment, (step) => report({ step, ...at }))
        }
      } catch (err) {
        this.#limited = err instanceof DailyLimitError
        // Without an answer, what the vault showed before stands.
        await this.#recheck().catch(() => {})
        throw this.#repeatable ? err : (this.#stop() ?? err)
      }
      // The only part was seen a moment ago. With more, a block of an earlier one may be gone.
      const kept = parts === 1 || (await this.#recheck())
      const stop = this.#stop()
      if (stop) {
        if (stop instanceof WalletError || pass === MOST_PASSES - 1) throw stop
      } else if (kept) return
    }
    throw new ConnectionError(true)
  }

  /** Why it has to stop, if a part is open or ended. An open one comes first: nobody may leave. */
  #stop(): Error | undefined {
    if (this.#payments.some((p) => p.lost)) return new ConnectionError(true)
    const reason = this.#payments.find((p) => p.ended)?.ended
    // Once the person knows, trying again starts these parts anew.
    for (const payment of this.#payments) payment.ended = undefined
    return reason && new WalletError(reason)
  }

  /**
   * Whether the vault still shows every part that was done. One that it dropped can land again, so
   * from then on it counts as sent without an answer.
   */
  async #recheck(): Promise<boolean> {
    const done = this.#payments.flatMap(({ done }) => (done ? [done] : []))
    this.#unchecked = true
    const kept = await this.#wallet.kept(done).catch(() => {
      throw new ConnectionError(true)
    })
    this.#unchecked = false
    for (const payment of this.#payments) {
      if (!payment.done || kept.has(payment.done)) continue
      payment.prepared = payment.lost = payment.done
      payment.done = undefined
    }
    return kept.size === done.length
  }

  /** Pays one part. Once an answer is lost only the vault can settle it, so it has the last word. */
  async #pay(payment: Payment, report: (step: Progress['step']) => void): Promise<void> {
    try {
      await this.#attempt(payment, report)
    } catch (err) {
      await this.#settle()
      if (!payment.done) throw err
    }
  }

  /** Asks the vault what became of every part whose answer was lost. */
  async #settle(): Promise<void> {
    for (const payment of this.#payments) {
      const { lost } = payment
      if (!lost) continue
      const outcome = await this.#wallet.outcome(lost).catch(() => 'open' as const)
      if (outcome === 'open') continue
      payment.lost = undefined
      payment.prepared = undefined
      if (typeof outcome === 'object') payment.done = lost
      else payment.ended = outcome
    }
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
        const { part, lost } = payment
        payment.prepared = await this.#prove(part, lost && deadlineOf(lost))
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

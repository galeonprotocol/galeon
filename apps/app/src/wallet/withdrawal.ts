// SPDX-License-Identifier: GPL-3.0-or-later
// One withdrawal from start to finish, for all or part of the money. It can stop on a problem
// and carry on later from the same place, without paying anything twice.
import { WalletError } from '@galeon/wallet-core'
import { ConnectionError, neverSent } from '../vault/vault.js'
import type { Part } from './choose.js'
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

export class Withdrawal {
  readonly #wallet: WalletSession
  readonly #parts: readonly Part[]
  readonly #destination: bigint
  #done = 0
  /** The current part, kept when sending fails so that it goes out again and not anew. */
  #prepared: PreparedWithdrawal | undefined
  /**
   * The last send of this part whose answer was lost. It can still land, so until the vault shows
   * what became of it, nothing else may be said or sent but this same note again.
   */
  #lost: PreparedWithdrawal | undefined

  private constructor(wallet: WalletSession, parts: readonly Part[], destination: bigint) {
    this.#wallet = wallet
    this.#parts = parts
    this.#destination = destination
  }

  static async plan(
    wallet: WalletSession,
    amount: bigint | 'all',
    destination: bigint
  ): Promise<Withdrawal> {
    return new Withdrawal(wallet, await wallet.plan(amount), destination)
  }

  get amount(): bigint {
    return sum(this.#parts)
  }

  /** What the vault has confirmed so far. */
  get sent(): bigint {
    return sum(this.#parts.slice(0, this.#done))
  }

  /** Runs what is left. Throws if it has to stop; calling it again carries on from there. */
  async run(report: (progress: Progress) => void): Promise<void> {
    while (this.#done < this.#parts.length) {
      const at = { part: this.#done + 1, parts: this.#parts.length }
      await this.#pay(this.#parts[this.#done], (step) => report({ step, ...at }))
      this.#done++
      this.#prepared = undefined
      this.#lost = undefined
    }
  }

  /** Pays one part. Whatever fails, a lost send that landed after all counts as paid. */
  async #pay(part: Part, report: (step: Progress['step']) => void): Promise<void> {
    try {
      await this.#attempt(part, report)
    } catch (err) {
      if (!this.#lost) throw err
      // Once an answer is lost, only the vault can settle it: no later failure does.
      const outcome = await this.#wallet.outcome(this.#lost).catch(() => 'open' as const)
      if (outcome === 'open') throw new ConnectionError(true)
      if (outcome === 'over') {
        this.#lost = undefined
        throw err instanceof ConnectionError && err.unanswered ? new ConnectionError() : err
      }
    }
  }

  /**
   * Proves and sends. A stale proof is made again once, by itself, and always with the same note:
   * the vault takes a note once, however many proofs spend it.
   */
  async #attempt(part: Part, report: (step: Progress['step']) => void): Promise<void> {
    for (let again = false; ; again = true) {
      if (!this.#prepared) {
        if (this.#lost && (await this.#wallet.find(this.#lost))) return
        report(again ? 'prepare again' : 'prepare')
        this.#prepared = await this.#wallet.prove(part, this.#destination)
      }
      report('send')
      try {
        await this.#wallet.send(this.#prepared)
        return
      } catch (err) {
        if (!neverSent(err)) this.#remember(this.#prepared)
        if (!isStale(err)) throw err
        // The vault refused this proof and always will. An earlier send may still have landed.
        this.#prepared = undefined
        if (again) throw err
      }
    }
  }

  /** Every proof of a part pays the same, so the one that can land the longest stands for all. */
  #remember(sent: PreparedWithdrawal): void {
    if (!this.#lost || sent.call.deadline > this.#lost.call.deadline) this.#lost = sent
  }
}

const sum = (parts: readonly Part[]): bigint => parts.reduce((total, p) => total + p.amount, 0n)

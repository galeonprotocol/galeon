// SPDX-License-Identifier: GPL-3.0-or-later
import type { FunctionRule } from './calls'
import { type ErrorCode, RelayError } from './errors'
import type { Store } from './store'

const GWEI = 1_000_000_000n
const DAY_MS = 86_400_000
const MINUTE_MS = 60_000

/** Rounds up, so the counters never show less than what was spent. */
const toGwei = (wei: bigint) => Number((wei + GWEI - 1n) / GWEI)

const toLimit = (wei: bigint) => Number(wei / GWEI)

const DAY_TTL = (2 * DAY_MS) / 1000

/** Money held for one call. It is saved with the call, so any later request can settle it. */
export interface Hold {
  readonly gwei: number
  readonly keys: readonly string[]
}

export class Limits {
  constructor(
    private readonly store: Store,
    private readonly limits: { dayWei: bigint; requestsPerMinute: number; lookupsPerDay: number },
    private readonly now: () => number = Date.now
  ) {}

  /** Adds first and compares after, so calls that run together can't pass the limit together. */
  async #take(key: string, amount: number, limit: number, ttl: number, code: ErrorCode) {
    if ((await this.store.add(key, amount, ttl)) <= limit) return
    await this.store.add(key, -amount, ttl)
    throw new RelayError(code)
  }

  /** Counts requests that reach the chain or the bundler, whether or not they are paid for. */
  async request(kind: 'send' | 'status'): Promise<void> {
    const key = `requests:${kind}:${Math.floor(this.now() / MINUTE_MS)}`
    await this.#take(key, 1, this.limits.requestsPerMinute, 120, 'busy')
  }

  /**
   * Admits one question about the price of a call. It comes before the bundler is asked, because
   * the bundler meters the question even if the call is then refused.
   */
  async quote(rule: FunctionRule): Promise<void> {
    const day = this.#day()
    const used = await Promise.all(
      [
        `day:${rule.name}:${day}`,
        `day:${day}`,
        `paid:${rule.name}:${day}`,
        `quotes:${rule.name}:${day}`,
      ].map(async (key) => Number((await this.store.get(key)) ?? 0))
    )
    const limits = [
      toLimit(rule.dayWei),
      toLimit(this.limits.dayWei),
      rule.callsPerDay,
      rule.quotesPerDay,
    ]
    if (used.some((amount, i) => amount >= limits[i]!)) throw new RelayError('daily_limit')

    const minute = `calls:${rule.name}:${Math.floor(this.now() / MINUTE_MS)}`
    await this.#take(minute, 1, rule.callsPerMinute, 120, 'busy')
    await this.#take(`quotes:${rule.name}:${day}`, 1, rule.quotesPerDay, DAY_TTL, 'daily_limit')
  }

  /** Whether the bundler may still be asked how a call ended. It meters that too. */
  async lookup(): Promise<boolean> {
    return (await this.store.add(`lookups:${this.#day()}`, 1, DAY_TTL)) <= this.limits.lookupsPerDay
  }

  #day(): number {
    return Math.floor(this.now() / DAY_MS)
  }

  /** Counts a paid call and holds the most it can cost, before the paymaster is asked to sponsor it. */
  async reserve(rule: FunctionRule, maxWei: bigint): Promise<Hold> {
    const day = this.#day()
    const paid = `paid:${rule.name}:${day}`
    await this.#take(paid, 1, rule.callsPerDay, DAY_TTL, 'daily_limit')
    try {
      return await this.#hold(rule, maxWei, day)
    } catch (error) {
      await this.store.add(paid, -1, DAY_TTL)
      throw error
    }
  }

  async #hold(rule: FunctionRule, maxWei: bigint, day: number): Promise<Hold> {
    const gwei = toGwei(maxWei)
    const own = `day:${rule.name}:${day}`
    const total = `day:${day}`
    await this.#take(own, gwei, toLimit(rule.dayWei), DAY_TTL, 'daily_limit')
    try {
      await this.#take(total, gwei, toLimit(this.limits.dayWei), DAY_TTL, 'daily_limit')
    } catch (error) {
      await this.store.add(own, -gwei, DAY_TTL)
      throw error
    }
    return { gwei, keys: [own, total] }
  }

  /** Gives back what a call didn't cost, once, whoever learns it first. */
  async settle(id: string, hold: Hold, actualWei: bigint): Promise<void> {
    const unused = hold.gwei - toGwei(actualWei)
    if (unused <= 0 || !(await this.store.set(`settled:${id}`, '1', DAY_TTL, true))) return
    for (const key of hold.keys) await this.store.add(key, -unused, DAY_TTL)
  }
}

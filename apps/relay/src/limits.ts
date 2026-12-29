// SPDX-License-Identifier: GPL-3.0-or-later
import type { FunctionRule } from './calls'
import { type ErrorCode, RelayError } from './errors'
import type { Store } from './store'

const GWEI = 1_000_000_000n
const DAY_MS = 86_400_000
const MINUTE_MS = 60_000

/** Rounds up, so the counters never show less than what was spent. */
const toGwei = (wei: bigint) => Number((wei + GWEI - 1n) / GWEI)

const DAY_TTL = (2 * DAY_MS) / 1000

/** Money held for one call. It is saved with the call, so any later request can settle it. */
export interface Hold {
  readonly gwei: number
  readonly keys: readonly string[]
}

export class Limits {
  constructor(
    private readonly store: Store,
    private readonly limits: { dayWei: bigint; requestsPerMinute: number },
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

  /** Holds the most a call can cost, before the paymaster is asked to sponsor it. */
  async reserve(rule: FunctionRule, maxWei: bigint): Promise<Hold> {
    const minute = `calls:${rule.name}:${Math.floor(this.now() / MINUTE_MS)}`
    await this.#take(minute, 1, rule.callsPerMinute, 120, 'busy')

    const day = Math.floor(this.now() / DAY_MS)
    const gwei = toGwei(maxWei)
    const own = `day:${rule.name}:${day}`
    const total = `day:${day}`
    await this.#take(own, gwei, Number(rule.dayWei / GWEI), DAY_TTL, 'daily_limit')
    try {
      await this.#take(total, gwei, Number(this.limits.dayWei / GWEI), DAY_TTL, 'daily_limit')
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

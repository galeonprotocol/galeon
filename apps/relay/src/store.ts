// SPDX-License-Identifier: GPL-3.0-or-later
// The relay keeps nothing itself. Counters and the hashes of sent calls live here.
import { RelayError } from './errors'

export interface Store {
  get(key: string): Promise<string | null>
  /** With `onlyIfNew`, returns false and changes nothing when the key exists. */
  set(key: string, value: string, ttlSeconds: number, onlyIfNew?: boolean): Promise<boolean>
  delete(key: string): Promise<void>
  /** Deletes the key only while it still holds this value. */
  deleteIf(key: string, value: string): Promise<void>
  /** Adds in one step and returns the new total. A new key starts at 0 with this lifetime. */
  add(key: string, amount: number, ttlSeconds: number): Promise<number>
}

/** For one long-lived process. A restart forgets the counters. */
export class MemoryStore implements Store {
  readonly #entries = new Map<string, { value: string; until: number }>()

  constructor(private readonly now: () => number = Date.now) {}

  #live(key: string) {
    const entry = this.#entries.get(key)
    return entry && entry.until > this.now() ? entry : undefined
  }

  async get(key: string) {
    return this.#live(key)?.value ?? null
  }

  async set(key: string, value: string, ttlSeconds: number, onlyIfNew = false) {
    if (onlyIfNew && this.#live(key)) return false
    for (const [k, e] of this.#entries) if (e.until <= this.now()) this.#entries.delete(k)
    this.#entries.set(key, { value, until: this.now() + ttlSeconds * 1000 })
    return true
  }

  async delete(key: string) {
    this.#entries.delete(key)
  }

  async deleteIf(key: string, value: string) {
    if (this.#live(key)?.value === value) this.#entries.delete(key)
  }

  async add(key: string, amount: number, ttlSeconds: number) {
    if (!this.#live(key)) await this.set(key, '0', ttlSeconds)
    const entry = this.#entries.get(key)!
    entry.value = String(Number(entry.value) + amount)
    return Number(entry.value)
  }
}

const DELETE_IF = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`

/** Redis over HTTP, with the REST format that Upstash publishes. */
export class RedisStore implements Store {
  constructor(
    private readonly url: string,
    private readonly token: string
  ) {}

  async #run(...command: (string | number)[]): Promise<unknown> {
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(5_000),
      })
      const body = (await response.json()) as { result?: unknown }
      if (!response.ok || body.result === undefined) throw new Error('refused')
      return body.result
    } catch {
      throw new RelayError('unavailable', 'store')
    }
  }

  async get(key: string) {
    const value = await this.#run('GET', key)
    return value === null ? null : String(value)
  }

  async set(key: string, value: string, ttlSeconds: number, onlyIfNew = false) {
    const options = onlyIfNew ? ['NX'] : []
    return (await this.#run('SET', key, value, 'EX', ttlSeconds, ...options)) === 'OK'
  }

  async delete(key: string) {
    await this.#run('DEL', key)
  }

  async deleteIf(key: string, value: string) {
    await this.#run('EVAL', DELETE_IF, 1, key, value)
  }

  async add(key: string, amount: number, ttlSeconds: number) {
    await this.set(key, '0', ttlSeconds, true)
    const total = await this.#run('INCRBY', key, amount)
    if (typeof total !== 'number') throw new RelayError('unavailable', 'store')
    return total
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// How fast the app asks a node, and what it does when that is too much for the node. Nodes have no
// common way to say so, so this goes by their words.
import { ConnectionError } from '../vault/vault.js'
import type { Transport } from './rpc.js'

/** Most pages of logs the app asks for at once. */
export const TOGETHER = 4
/** Requests for the same thing before the app gives up on a node that keeps putting it off. */
const MOST_TRIES = 5
/** Longest pause, in milliseconds. */
const LONGEST = 8_000
/** Answers in a row after which one more page may be on its way at once. */
const STEADY = 16

/** The node won't give that much in one answer. Less may do. */
export class TooLargeError extends ConnectionError {}
/** The node has had too many requests. The same one may do in a while. */
export class BusyError extends ConnectionError {}
/**
 * The request failed and nobody knows why. A browser shows no more than this when a busy node, or
 * whatever protects it, refuses a request without the headers that other sites need.
 */
export class NoAnswerError extends ConnectionError {}

const BUSY = /\brate\b|too many requests|throttl|per (second|minute|day)|capacity|quota/i
/** Too much of something that a smaller page has less of. */
const MUCH = /too (large|big|wide|many|long)|(more|greater) than|exceed|limit|\bmax|up to|at most/i
const OF_A_PAGE = /\b(blocks?|range|logs?|results?|response|size)\b|query timeout/i
/** The same words, about blocks that the node doesn't have yet. Asking for fewer won't help. */
const NOT_THERE = /\bhead\b|beyond|future|unknown|not found/i
/** The code for a limit. It doesn't say of what. */
const LIMIT = -32005

/** What a node's error means for whoever asked. A limit that isn't of the page is one of requests. */
export function refused(method: string, error: unknown): ConnectionError {
  const { message, code } = (error ?? {}) as { message?: unknown; code?: unknown }
  const text = (typeof message === 'string' ? message.slice(0, 500) : '').replace(/eth_\w+/g, '')
  if (BUSY.test(text)) return new BusyError()
  if (NOT_THERE.test(text)) return new ConnectionError()
  if (MUCH.test(text) && OF_A_PAGE.test(text))
    return method === 'eth_getLogs' ? new TooLargeError() : new ConnectionError()
  return code === LIMIT || (/exceed|limit/i.test(text) && !/\bgas\b/i.test(text))
    ? new BusyError()
    : new ConnectionError()
}

/** The pace of one read. Its requests share it, so when one is put off the others wait too. */
export class Pace {
  together = TOGETHER
  #pause = 0
  #until = 0
  #answers = 0
  #row = 0

  /** `first` is the first pause, in milliseconds. Each one after it is twice as long. */
  constructor(readonly first: number) {}

  /** Waits until the node may be asked again, or `signal` stops the read. */
  async ready(signal: AbortSignal): Promise<void> {
    for (let left = this.#left(); left > 0 && !signal.aborted; left = this.#left()) {
      await new Promise<void>((done) => {
        const stop = () => (clearTimeout(timer), done())
        const timer = setTimeout(() => (signal.removeEventListener('abort', stop), done()), left)
        signal.addEventListener('abort', stop, { once: true })
      })
    }
  }

  /** After an answer. */
  answered(): void {
    this.#answers++
    if (this.#left() > 0) return
    this.#pause = 0
    if (++this.#row % STEADY === 0) this.together = Math.min(TOGETHER, this.together + 1)
  }

  /**
   * Whether the node put a request off. One without an answer counts if many had theirs before it in
   * the same read. Otherwise the device is offline, and the person should hear that at once.
   */
  isBusy(err: unknown): boolean {
    return err instanceof BusyError || (err instanceof NoAnswerError && this.#answers >= STEADY)
  }

  /** After a request the node put off. Those that were under way together count once. */
  slower(): void {
    this.#row = 0
    if (this.#left() > 0) return
    this.together = Math.max(1, Math.floor(this.together / 2))
    this.#pause = Math.min(LONGEST, this.#pause * 2 || this.first)
    // Not the same for everyone, or all the devices it put off would come back at once.
    this.#until = performance.now() + this.#pause * (1 + Math.random() / 4)
  }

  #left(): number {
    return this.#until - performance.now()
  }
}

/** The same node, asked at a pace it can take, until `signal`. */
export function paced(transport: Transport, pace: Pace, signal: AbortSignal): Transport {
  return async (method, params) => {
    for (let tries = 1; tries <= MOST_TRIES; tries++) {
      await pace.ready(signal)
      if (signal.aborted) break
      try {
        const answer = await transport(method, params, signal)
        pace.answered()
        return answer
      } catch (err) {
        if (!pace.isBusy(err)) throw err
        pace.slower()
      }
    }
    throw new ConnectionError()
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Someone has to pay for the calls. A person's wallet has nothing to pay with, so it hands its
// calls to a sender, who can carry them but can't change them.
import { ConnectionError, DailyLimitError, NotSent } from '../vault/vault.js'
import { type Call, hexAddress } from './rpc.js'

export { NotSent }

export interface Sender {
  /**
   * Account that signs the transactions. Missing when the app doesn't know it, as with a service
   * that sends for others.
   */
  readonly address?: bigint
  /**
   * Sends the call and returns the transaction's hash, without `0x`. Throws `NotSent` only when
   * it is certain that nothing went out, and `CallReverted` when the vault refused the call.
   * After any other error, nobody knows.
   */
  send(call: Call): Promise<string>
}

/**
 * The sender says that the vault refused the call, in a block or when trying it. The transaction,
 * if there is one, can look successful: the relay's holds calls of others, and each fails alone.
 */
export class CallReverted extends Error {
  override readonly name = 'CallReverted'
  constructor(readonly tx?: string) {
    super('the call reverted')
  }
}

/** The only codes that promise nothing was sent, by the relay's README. */
const NOTHING_SENT = new Set(['bad_request', 'too_large', 'call_not_allowed', 'origin_not_allowed'])
/** Codes that pass with time. The same call can go again, because the relay never pays it twice. */
const PASSING = new Set(['in_progress', 'busy', 'sponsor_refused', 'unavailable', 'internal'])

/** Requests without an answer, one after the other, before it gives up on the connection. */
const MOST_SILENT = 3

/** Milliseconds. `answer` is longer than the 60 seconds a relay may wait for a block. */
export interface Patience {
  readonly answer: number
  /** Before asking again: the first pause, which doubles up to the longest. */
  readonly pause: number
  readonly longest: number
  /** After this, it stops asking. The vault still says what happened. */
  readonly total: number
}
const PATIENCE: Patience = { answer: 70_000, pause: 2_000, longest: 10_000, total: 100_000 }

type Answer =
  | { readonly status: 'done' | 'reverted'; readonly tx: string }
  | { readonly status: 'pending'; readonly id: string }
  | { readonly status: 'expired' }
  | { readonly error: string }
  /** No answer, or none that the relay gives. */
  | undefined

function parseAnswer(x: unknown): Answer {
  if (!x || typeof x !== 'object') return undefined
  const { status, id, transaction, error } = x as Record<string, unknown>
  if (typeof error === 'string') return { error }
  const hash = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-f]{64}$/i.test(v)
  if (status === 'expired') return { status }
  if (status === 'pending' && hash(id)) return { status, id }
  if ((status === 'done' || status === 'reverted') && hash(transaction))
    return { status, tx: transaction.slice(2).toLowerCase() }
  return undefined
}

/**
 * Hands calls to the relay of `apps/relay` and follows them until it knows how they ended. What
 * the relay says is never the last word on a payment: the vault's history is.
 */
export function relaySender(
  url: string,
  patience: Patience = PATIENCE,
  fetcher: typeof fetch = fetch
): Sender {
  const base = url.replace(/\/$/, '')

  async function ask(path: string, body: object, left: number): Promise<Answer> {
    try {
      const response = await fetcher(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.ceil(Math.max(1, Math.min(patience.answer, left)))),
      })
      return parseAnswer(await response.json())
    } catch {
      return undefined
    }
  }

  return {
    async send({ to, data }) {
      const end = performance.now() + patience.total
      let pause = patience.pause
      /** What to look up, once the relay has sent the call. */
      let id: string | undefined
      /** A refusal speaks only for its own request, and an earlier one may have sent the call. */
      let first = true
      let silent = 0
      for (;;) {
        const left = end - performance.now()
        const answer = id
          ? await ask('/status', { id }, left)
          : await ask('/', { to: hexAddress(to), data }, left)
        if (answer && 'error' in answer) {
          const { error } = answer
          if (first && NOTHING_SENT.has(error)) throw new NotSent(error)
          if (!id && error === 'would_revert') throw new CallReverted()
          if (error === 'daily_limit') throw new DailyLimitError()
          // The relay lost its record. Sending the same call again finds out, or pays nothing.
          if (id && error === 'not_found') id = undefined
          else if (!PASSING.has(error)) throw new ConnectionError(true)
        } else if (answer?.status === 'done') return answer.tx
        else if (answer?.status === 'reverted') throw new CallReverted(answer.tx)
        else if (answer?.status === 'pending') id = answer.id
        // It never reached a block, so the same call goes again.
        else if (answer?.status === 'expired') id = undefined
        first = false
        silent = answer ? 0 : silent + 1
        if (silent === MOST_SILENT || performance.now() + pause >= end)
          throw new ConnectionError(true)
        await new Promise((done) => setTimeout(done, pause))
        pause = Math.min(pause * 2, patience.longest)
      }
    },
  }
}

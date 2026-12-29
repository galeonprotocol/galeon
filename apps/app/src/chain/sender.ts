// SPDX-License-Identifier: GPL-3.0-or-later
// Someone has to pay for the calls. A person's wallet has nothing to pay with, so it hands its
// calls to a sender, who can carry them but can't change them.
import { ConnectionError } from '../vault/vault.js'
import { type Call, TIMEOUT_MS, hexAddress } from './rpc.js'

export interface Sender {
  /**
   * Account that signs the transactions. Missing when the app doesn't know it, as with a service
   * that sends for others.
   */
  readonly address?: bigint
  /**
   * Sends the call and returns the transaction's hash, without `0x`. Throws `NotSent` only when
   * it is certain that nothing went out. After any other error, nobody knows.
   */
  send(call: Call): Promise<string>
}

/** The sender turned the call down. `code` says why. */
export class NotSent extends Error {
  override readonly name = 'NotSent'
  constructor(readonly code: string) {
    super(`not sent: ${code}`)
  }
}

/**
 * Hands calls to a service over HTTP: `{to, data}` for `{tx}`, or `{error}` with a fixed code.
 * `refusals` are the codes that promise nothing was sent. Any other counts as unknown.
 */
export function httpSender(
  url: string,
  refusals: ReadonlySet<string> = new Set(),
  fetcher: typeof fetch = fetch
): Sender {
  return {
    async send({ to, data }) {
      let reply: { tx?: unknown; error?: unknown } | null
      try {
        const response = await fetcher(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ to: hexAddress(to), data }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        reply = await response.json()
      } catch {
        throw new ConnectionError(true)
      }
      const { tx, error } = reply ?? {}
      if (typeof error === 'string' && refusals.has(error)) throw new NotSent(error)
      if (typeof tx !== 'string' || !/^0x[0-9a-f]{64}$/i.test(tx)) throw new ConnectionError(true)
      return tx.slice(2).toLowerCase()
    },
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Nobody waits forever for a vault. A read that takes too long counts as no connection, and a call
// that was sent counts as unanswered, because it can still land.
import { ConnectionError, type Vault } from './vault.js'

/** Longest waits, in milliseconds. */
export interface Limits {
  readonly read: number
  readonly send: number
}

/**
 * A first read can take many requests. A call can take 100 seconds at the relay, a minute until
 * its receipt shows and another until the reads reach its block.
 */
export const LIMITS: Limits = { read: 120_000, send: 260_000 }

async function within<T>(ms: number, work: Promise<T>, late: ConnectionError): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(late), ms)
  })
  try {
    return await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
  }
}

/** The same vault, with an end to every wait. Work that is late carries on behind it. */
export function withLimits(vault: Vault, { read, send }: Limits): Vault {
  const reading = <T>(work: Promise<T>) => within(read, work, new ConnectionError())
  const sending = <T>(work: Promise<T>) => within(send, work, new ConnectionError(true))
  return {
    identity: vault.identity,
    history: () => reading(vault.history()),
    viewingKey: (owner) => reading(vault.viewingKey(owner)),
    ether: (account) => reading(vault.ether(account)),
    register: (owner, sign) => sending(vault.register(owner, sign)),
    withdraw: (call) => sending(vault.withdraw(call)),
    publicReturn: (call, sign) => sending(vault.publicReturn(call, sign)),
  }
}

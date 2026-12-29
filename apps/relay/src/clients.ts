// SPDX-License-Identifier: GPL-3.0-or-later
// Limits what one client can ask for, so it can't use up what everyone shares.
import { createHmac, randomBytes } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'
import { RelayError } from './errors'

export interface ClientLimit {
  /** Header in which the host reports the client's address. */
  readonly header: string
  readonly requestsPerMinute: number
}

const MINUTE_MS = 60_000
/** Bounds the memory. Clients beyond it in one minute are counted together. */
const MAX_CLIENTS = 10_000
/** Requests without one valid address are counted together too. */
const UNKNOWN = 'unknown'

/** One address for each client: all of an IPv4, or the /64 that one IPv6 customer gets. */
export function clientNetwork(value: string | null): string | undefined {
  const address = value?.trim() ?? ''
  if (isIPv4(address)) return address
  if (!isIPv6(address) || address.includes('%')) return undefined
  // The URL parser writes every form of an address in the same way.
  const [head = '', tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
  const mapped = groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff'
  if (!mapped) return groups.slice(0, 4).join(':')
  return groups
    .slice(6)
    .flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255])
    .join('.')
}

/**
 * Counts in memory only. An address is hashed with a salt that this process makes and never shows,
 * and the counts are dropped every minute.
 */
export class ClientLimits {
  readonly #salt = randomBytes(32)
  #minute = 0
  #counts = new Map<string, number>()

  constructor(
    private readonly limit: ClientLimit,
    private readonly now: () => number = Date.now
  ) {}

  /** Throws `busy` when this client has used up its requests of this kind for the minute. */
  check(headers: Headers, kind: 'send' | 'status'): void {
    const minute = Math.floor(this.now() / MINUTE_MS)
    if (minute !== this.#minute) {
      this.#minute = minute
      const counts = new Map<string, number>()
      this.#counts = counts
      // Without more requests nothing else would drop them.
      setTimeout(() => counts.clear(), MINUTE_MS).unref()
    }
    const network = clientNetwork(headers.get(this.limit.header))
    let key = `${kind}:${network ? this.#hash(network) : UNKNOWN}`
    if (!this.#counts.has(key) && this.#counts.size >= MAX_CLIENTS) key = `${kind}:${UNKNOWN}`
    const count = (this.#counts.get(key) ?? 0) + 1
    if (count > this.limit.requestsPerMinute) throw new RelayError('busy')
    this.#counts.set(key, count)
  }

  #hash(network: string): string {
    return createHmac('sha256', this.#salt).update(network).digest('base64')
  }
}

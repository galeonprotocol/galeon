// SPDX-License-Identifier: GPL-3.0-or-later
// The few JSON-RPC calls the app makes. Every answer comes from outside, so each is checked.
import { ConnectionError } from '../vault/vault.js'
import { BusyError, NoAnswerError, Pace, TooLargeError, paced, refused } from './pace.js'

export interface RawLog {
  readonly address: string
  readonly topics: readonly string[]
  readonly data: string
  readonly blockNumber: number
  readonly blockHash: string
  readonly tx: string
  readonly index: number
}

/** A call as a contract receives it. */
export interface Call {
  readonly to: bigint
  /** Hex with `0x`. */
  readonly data: string
  /** Account that makes the call, if the contract may ask who it is. */
  readonly from?: bigint
}

/** The contract refused. `data` is its error, still encoded. */
export class CallRefused extends Error {
  override readonly name = 'CallRefused'
  constructor(readonly data: string) {
    super('refused')
  }
}

/**
 * Sends one request and returns its `result`. Throws `CallRefused` or `ConnectionError`. It stops
 * when `signal` does.
 */
export type Transport = (
  method: string,
  params: readonly unknown[],
  signal?: AbortSignal
) => Promise<unknown>

/** `latest` can still change. `finalized` can't, and comes many minutes later. */
export type BlockTag = 'latest' | 'safe' | 'finalized'

/** Longest wait for any one answer. */
export const TIMEOUT_MS = 20_000
/** Largest answer the app reads. The longest approvals list the vault's tree can hold fits. */
export const MOST_BYTES = 24 * 2 ** 20
/** Most requests for the logs of one read. A node that needs more made its height up. */
export const MOST_PAGES = 20_000

const HEX = /^0x[0-9a-f]*$/i

/** First pause after a node puts a request off, in milliseconds. */
const PAUSE_MS = 500
/** A node that refuses a page this many times smaller than `logRange` isn't refusing its size. */
const MOST_SMALLER = 1024
/** Pages in a row after which a range that was made smaller grows again. */
const GROWS_AFTER = 64

/** The JSON of an answer. Stops downloading one that is too long. */
export async function readJson(response: Response, most = MOST_BYTES): Promise<unknown> {
  const reader = response.body?.getReader()
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true }
    if (done || !value) break
    size += value.length
    if (size > most) {
      await reader?.cancel().catch(() => {})
      throw new TooLargeError()
    }
    parts.push(value)
  }
  return JSON.parse(await new Blob(parts).text())
}

export function httpTransport(url: string, fetcher: typeof fetch = fetch): Transport {
  let id = 0
  return async (method, params, signal) => {
    let reply: { result?: unknown; error?: { data?: unknown; message?: unknown } } | null
    const limit = AbortSignal.timeout(TIMEOUT_MS)
    try {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
      })
      if (response.status === 429) throw new BusyError()
      if (response.status === 413) throw new TooLargeError()
      reply = (await readJson(response)) as typeof reply
    } catch (err) {
      if (err instanceof ConnectionError) throw err
      // One that took too long isn't asked for again in the same read.
      throw limit.aborted ? new ConnectionError() : new NoAnswerError()
    }
    const data = reply?.error?.data
    if (typeof data === 'string' && HEX.test(data)) throw new CallRefused(data)
    if (reply?.error) throw refused(method, reply.error)
    // A node that is behind catches up with time, like a bad connection.
    if (!reply || reply.result === undefined) throw new ConnectionError()
    return reply.result
  }
}

/** An answer that isn't what was asked for is as good as none. */
function expect(ok: unknown): asserts ok {
  if (!ok) throw new ConnectionError()
}

function quantity(x: unknown): number {
  expect(typeof x === 'string' && /^0x[0-9a-f]{1,13}$/i.test(x))
  return Number(x)
}
function hex(x: unknown, bytes?: number): string {
  expect(typeof x === 'string' && HEX.test(x) && x.length % 2 === 0)
  expect(bytes === undefined || x.length === 2 + bytes * 2)
  return x.toLowerCase()
}

export const hexAddress = (x: bigint): string => '0x' + x.toString(16).padStart(40, '0')
const hexNumber = (x: number): string => '0x' + x.toString(16)

function parseLog(x: unknown): RawLog {
  expect(x && typeof x === 'object')
  const log = x as Record<string, unknown>
  expect(Array.isArray(log.topics) && log.removed !== true)
  return {
    address: hex(log.address, 20),
    topics: log.topics.map((t) => hex(t, 32)),
    data: hex(log.data),
    blockNumber: quantity(log.blockNumber),
    blockHash: hex(log.blockHash, 32).slice(2),
    tx: hex(log.transactionHash, 32).slice(2),
    index: quantity(log.logIndex),
  }
}

/**
 * A list of logs as a node gives it, which should be all of `address` from `start` to `end`. In
 * order, and with nothing in them that the app has no use for.
 */
export function parseLogs(found: unknown, address: bigint, start: number, end: number): RawLog[] {
  expect(Array.isArray(found))
  const own = hexAddress(address)
  const logs = found.map(parseLog)
  expect(logs.every((l) => l.address === own && l.blockNumber >= start && l.blockNumber <= end))
  return logs.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index)
}

/** A log in the form that `parseLogs` takes. */
export const logJson = (log: RawLog): object => ({
  ...{ address: log.address, topics: log.topics, data: log.data },
  ...{ blockNumber: hexNumber(log.blockNumber), blockHash: '0x' + log.blockHash },
  ...{ transactionHash: '0x' + log.tx, logIndex: hexNumber(log.index) },
})

/** Logs of some blocks in a row, in order. `end` is the last of those blocks. */
export interface Page {
  readonly end: number
  readonly logs: readonly RawLog[]
}

/** A block. Two can have the same number, one on each branch, but never the same hash. */
export interface Block {
  readonly number: number
  /** 32 bytes in hex, without `0x`. */
  readonly hash: string
  readonly time: bigint
}

export class Rpc {
  /** Less than `logRange` once the node refused that many. */
  #range: number
  /** Pages in a row that the node gave since. */
  #given = 0

  constructor(
    readonly transport: Transport,
    /** Most blocks to ask logs for in one request. */
    readonly logRange: number,
    readonly pace = new Pace(PAUSE_MS)
  ) {
    this.#range = logRange
  }

  /** The same node for one read, which ends when `signal` does. It waits when the node is busy. */
  until(signal: AbortSignal): Rpc {
    const pace = new Pace(this.pace.first)
    return new Rpc(paced(this.transport, pace, signal), this.logRange, pace)
  }

  /** For everything but a trial call: a node that refuses a read has given no answer. */
  async #ask(method: string, params: readonly unknown[]): Promise<unknown> {
    return this.transport(method, params).catch((err: unknown) => {
      throw err instanceof CallRefused ? new ConnectionError() : err
    })
  }

  async block(at: BlockTag | number): Promise<Block> {
    const name = typeof at === 'number' ? hexNumber(at) : at
    const block = await this.#ask('eth_getBlockByNumber', [name, false])
    expect(block && typeof block === 'object')
    const { number, hash, timestamp } = block as Record<string, unknown>
    expect(typeof at !== 'number' || quantity(number) === at)
    return {
      number: quantity(number),
      hash: hex(hash, 32).slice(2),
      time: BigInt(quantity(timestamp)),
    }
  }

  /** Reads at a block, which must still be in the chain, or at the latest one. */
  async read(call: Call, block?: Pick<Block, 'hash'>): Promise<string> {
    const at = block ? { blockHash: '0x' + block.hash, requireCanonical: true } : 'latest'
    const tx = { to: hexAddress(call.to), data: call.data }
    return hex(await this.#ask('eth_call', [tx, at]))
  }

  /** Tries a call that would change something. Throws `CallRefused` if the contract refuses it. */
  async call(call: Call): Promise<string> {
    const from = call.from === undefined ? {} : { from: hexAddress(call.from) }
    const tx = { ...from, to: hexAddress(call.to), data: call.data }
    return hex(await this.transport('eth_call', [tx, 'latest']))
  }

  /** Every log of `address` in `from..to`, in order. A few pages are on their way at once. */
  async *pages(address: bigint, from: number, to: number): AsyncGenerator<Page, void> {
    const coming: Promise<Page>[] = []
    let stopped = false
    try {
      for (let next = from; next <= to || coming.length;) {
        while (next <= to && coming.length < this.pace.together) {
          const end = Math.min(to, next + this.#range - 1)
          const page = this.#page(address, next, end)
          page.catch(() => {}) // heard when its turn comes, if an earlier one doesn't fail first
          coming.push(page)
          next = end + 1
        }
        const page = await (coming.shift() as Promise<Page>)
        stopped = true
        yield page
        stopped = false
      }
    } finally {
      // Whoever stops here may read again at once, and that isn't on top of these.
      if (stopped) await Promise.allSettled(coming)
    }
  }

  /** One page, in as many requests as the node makes it take. */
  async #page(address: bigint, from: number, to: number): Promise<Page> {
    const logs: RawLog[] = []
    for (let start = from; start <= to;) {
      const end = Math.min(to, start + this.#range - 1)
      const where = { fromBlock: hexNumber(start), toBlock: hexNumber(end) }
      try {
        const found = await this.#ask('eth_getLogs', [{ address: hexAddress(address), ...where }])
        logs.push(...parseLogs(found, address, start, end))
        start = end + 1
        if (this.#range < this.logRange && ++this.#given % GROWS_AFTER === 0)
          this.#range = Math.min(this.logRange, this.#range * 2)
      } catch (err) {
        const blocks = end - start + 1
        const least = Math.max(1, this.logRange / MOST_SMALLER)
        if (!(err instanceof TooLargeError) || blocks <= least) throw err
        // The pages after this one are smaller too, for a while.
        this.#range = Math.min(this.#range, Math.ceil(blocks / 2))
        this.#given = 0
      }
    }
    return { end: to, logs }
  }

  /** What an account has, in wei. */
  async balance(account: bigint): Promise<bigint> {
    const found = await this.#ask('eth_getBalance', [hexAddress(account), 'latest'])
    expect(typeof found === 'string' && /^0x[0-9a-f]{1,64}$/i.test(found))
    return BigInt(found)
  }

  /** `undefined` until the transaction is in a block. */
  async receipt(
    tx: string
  ): Promise<{ readonly ok: boolean; readonly height: number } | undefined> {
    const found = await this.#ask('eth_getTransactionReceipt', ['0x' + tx])
    if (found === null) return undefined
    expect(typeof found === 'object')
    const { status, blockNumber } = found as Record<string, unknown>
    return { ok: quantity(status) === 1, height: quantity(blockNumber) }
  }
}

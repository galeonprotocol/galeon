// SPDX-License-Identifier: GPL-3.0-or-later
// The few JSON-RPC calls the app makes. Every answer comes from outside, so each is checked.
import { ConnectionError } from '../vault/vault.js'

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
      throw new ConnectionError()
    }
    parts.push(value)
  }
  return JSON.parse(await new Blob(parts).text())
}

export function httpTransport(url: string, fetcher: typeof fetch = fetch): Transport {
  let id = 0
  return async (method, params, signal) => {
    let reply: { result?: unknown; error?: { data?: unknown } } | null
    const limit = AbortSignal.timeout(TIMEOUT_MS)
    try {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
      })
      reply = (await readJson(response)) as typeof reply
    } catch {
      throw new ConnectionError()
    }
    const data = reply?.error?.data
    if (typeof data === 'string' && HEX.test(data)) throw new CallRefused(data)
    // Limits, overload and a node that is behind all pass with time, like a bad connection.
    if (!reply || reply.error || reply.result === undefined) throw new ConnectionError()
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

/** A block. Two can have the same number, one on each branch, but never the same hash. */
export interface Block {
  readonly number: number
  /** 32 bytes in hex, without `0x`. */
  readonly hash: string
  readonly time: bigint
}

export class Rpc {
  constructor(
    readonly transport: Transport,
    /** Most blocks to ask logs for in one request. */
    readonly logRange: number
  ) {}

  /** The same node, for work that ends when `signal` does. */
  until(signal: AbortSignal): Rpc {
    return new Rpc(async (method, params) => {
      expect(!signal.aborted)
      return this.transport(method, params, signal)
    }, this.logRange)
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

  /** Every log of `address` in `from..to`, in order. */
  async logs(address: bigint, from: number, to: number): Promise<RawLog[]> {
    const out: RawLog[] = []
    const own = hexAddress(address)
    for (let start = from; start <= to; start += this.logRange) {
      const end = Math.min(to, start + this.logRange - 1)
      const range = { address: own, fromBlock: hexNumber(start), toBlock: hexNumber(end) }
      const found = await this.#ask('eth_getLogs', [range])
      expect(Array.isArray(found))
      const logs = found.map(parseLog)
      expect(logs.every((l) => l.address === own && l.blockNumber >= start && l.blockNumber <= end))
      out.push(...logs)
    }
    return out.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index)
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

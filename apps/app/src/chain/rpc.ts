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

/** Sends one request and returns its `result`. Throws `CallRefused` or `ConnectionError`. */
export type Transport = (method: string, params: readonly unknown[]) => Promise<unknown>

/** `latest` can still change. `finalized` can't, and comes many minutes later. */
export type BlockTag = 'latest' | 'safe' | 'finalized'

/** Longest wait for any one answer. */
export const TIMEOUT_MS = 20_000

const HEX = /^0x[0-9a-f]*$/i

export function httpTransport(url: string, fetcher: typeof fetch = fetch): Transport {
  let id = 0
  return async (method, params) => {
    let reply: { result?: unknown; error?: { data?: unknown } }
    try {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      reply = await response.json()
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

export class Rpc {
  constructor(
    private readonly transport: Transport,
    private readonly logRange: number
  ) {}

  async block(tag: BlockTag): Promise<{ readonly number: number; readonly time: bigint }> {
    const block = await this.transport('eth_getBlockByNumber', [tag, false])
    expect(block && typeof block === 'object')
    const { number, timestamp } = block as Record<string, unknown>
    return { number: quantity(number), time: BigInt(quantity(timestamp)) }
  }

  async call(call: Call, block?: number): Promise<string> {
    const at = block === undefined ? 'latest' : hexNumber(block)
    const from = call.from === undefined ? {} : { from: hexAddress(call.from) }
    const tx = { ...from, to: hexAddress(call.to), data: call.data }
    return hex(await this.transport('eth_call', [tx, at]))
  }

  /** Every log of `address` in `from..to`, in order. */
  async logs(address: bigint, from: number, to: number): Promise<RawLog[]> {
    const out: RawLog[] = []
    const own = hexAddress(address)
    for (let start = from; start <= to; start += this.logRange) {
      const end = Math.min(to, start + this.logRange - 1)
      const range = { address: own, fromBlock: hexNumber(start), toBlock: hexNumber(end) }
      const found = await this.transport('eth_getLogs', [range])
      expect(Array.isArray(found))
      const logs = found.map(parseLog)
      expect(logs.every((l) => l.address === own && l.blockNumber >= start && l.blockNumber <= end))
      out.push(...logs)
    }
    return out.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index)
  }

  /** `undefined` until the transaction is in a block. */
  async receipt(
    tx: string
  ): Promise<{ readonly ok: boolean; readonly height: number } | undefined> {
    const found = await this.transport('eth_getTransactionReceipt', ['0x' + tx])
    if (found === null) return undefined
    expect(typeof found === 'object')
    const { status, blockNumber } = found as Record<string, unknown>
    return { ok: quantity(status) === 1, height: quantity(blockNumber) }
  }
}

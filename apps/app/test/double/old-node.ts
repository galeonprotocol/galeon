// SPDX-License-Identifier: GPL-3.0-or-later
// The node of chain.ts on a chain that has gone on for a long time: its events are far apart, with
// empty blocks between them. It says how much it was asked, and can be slow, strict or busy.
import { ConnectionError } from '../../src/vault/vault.js'
import { BusyError, TooLargeError } from '../../src/chain/pace.js'
import { Rpc, type Transport, hexAddress } from '../../src/chain/rpc.js'
import type { chainOver } from './chain.js'

/** Blocks that Base makes in a day. */
export const DAY = 432_000
/** Blocks after which this chain calls one final. */
export const UNSETTLED = 4_500

const hex = (x: number) => '0x' + x.toString(16)
type Log = { blockNumber: string; blockHash: string; logIndex: string }

export function oldNode(chain: ReturnType<typeof chainOver>, height: number) {
  const node = {
    height,
    /** Changes the hash of every block from this one on. */
    branch: { from: Infinity, name: '00' },
    /** Milliseconds each answer takes. */
    delay: 0,
    /** Most blocks in a page. */
    most: 50_000,
    /** Answers that are put off before the next one is given. */
    busy: 0,
    /** Every method asked for, and the pages among them. */
    asked: [] as string[],
    pages: [] as [number, number][],
    /** Most pages that were on their way at once. */
    together: 0,
    /**
     * Blocks that go by before each new event, for a chain that moves on and has the clock of its
     * vault. Without them, a test moves `height` itself.
     */
    stride: 0,
    /** Block of each event, by its place. Later events are in the latest block. */
    places: [] as number[],
  }
  let coming = 0
  const hashOf = (n: number) => {
    const { from, name } = node.branch
    return '0x' + (n >= from ? name : '00') + n.toString(16).padStart(62, '0')
  }
  const real = async (method: string, ...params: unknown[]) => chain.transport(method, params)
  const newest = async () =>
    (await real('eth_getBlockByNumber', 'latest', false)) as { number: string; timestamp: string }
  async function blockOf(n: number) {
    const now = node.stride ? Number((await newest()).timestamp) : 1_800_000_000 + node.height / 5
    const time = Math.floor(now - (node.height - n) / 5)
    return { number: hex(n), hash: hashOf(n), timestamp: hex(time) }
  }
  /** Puts what happened since in a new block. Whoever asked for the latest before doesn't see it. */
  async function moveOn(): Promise<void> {
    const events = Number((await newest()).number)
    if (!node.stride || events <= node.places.length) return
    node.height += node.stride
    while (node.places.length < events) node.places.push(node.height)
  }
  /** Gives a block to each event that has none, and says how many there are up to a block. */
  async function upTo(block: number): Promise<number> {
    const events = Number((await newest()).number)
    while (!node.stride && node.places.length < events) node.places.push(node.height)
    return node.places.slice(0, events).filter((at) => at <= block).length
  }
  async function logs(from: number, to: number): Promise<Log[]> {
    await upTo(to)
    const address = hexAddress(chain.network.identity.vault)
    const range = { address, fromBlock: '0x1', toBlock: hex(node.places.length) }
    const all = (await real('eth_getLogs', range)) as Log[]
    return all
      .map((log) => {
        const event = Number(log.blockNumber)
        const at = node.places[event - 1]
        const logIndex = hex(event * 10 + Number(log.logIndex))
        return { ...log, logIndex, blockNumber: hex(at), blockHash: hashOf(at) }
      })
      .filter((log) => Number(log.blockNumber) >= from && Number(log.blockNumber) <= to)
  }
  async function page(from: number, to: number): Promise<Log[]> {
    node.pages.push([from, to])
    if (to > node.height) throw new ConnectionError()
    if (to - from >= node.most) throw new TooLargeError()
    return logs(from, to)
  }
  async function answer(method: string, params: readonly unknown[]): Promise<unknown> {
    const [first, at] = params as [never, { blockHash?: string } | undefined]
    if (method === 'eth_getLogs') {
      const { fromBlock, toBlock } = first as Record<string, string>
      return page(Number(fromBlock), Number(toBlock))
    }
    if (method === 'eth_getBlockByNumber') {
      if (first === 'latest') await moveOn()
      const tags: Record<string, number> = {
        latest: node.height,
        finalized: Math.max(1, node.height - UNSETTLED),
      }
      const n = tags[first as string] ?? Number(first)
      return n > node.height ? null : blockOf(n)
    }
    if (method !== 'eth_call' || !at?.blockHash) return real(method, ...params)
    const n = parseInt(at.blockHash.slice(4), 16)
    if (at.blockHash !== hashOf(n)) throw new ConnectionError()
    const events = await upTo(n)
    const { hash } = (await real('eth_getBlockByNumber', hex(events), false)) as { hash: string }
    return real(method, first, { ...at, blockHash: hash })
  }
  const transport: Transport = async (method, params, signal) => {
    node.asked.push(method)
    const isPage = method === 'eth_getLogs'
    if (isPage) node.together = Math.max(node.together, ++coming)
    try {
      await new Promise((done) => setTimeout(done, node.delay))
      if (signal?.aborted) throw new ConnectionError()
      if (node.busy > 0) {
        node.busy--
        throw new BusyError()
      }
      return await answer(method, params)
    } finally {
      if (isPage) coming--
    }
  }
  /** Starts the counts again. */
  const clear = () => {
    node.asked.length = 0
    node.pages.length = 0
    node.together = 0
  }
  return Object.assign(node, {
    transport,
    clear,
    rpc: (range = 50_000) => new Rpc(transport, range),
  })
}

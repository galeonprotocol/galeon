// SPDX-License-Identifier: GPL-3.0-or-later
// Reading a vault with a long past: how much the app asks for, what it keeps on the device, and what
// it does when the node or that copy is wrong.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Trees, WalletError } from '@galeon/wallet-core'
import { NoAnswerError, Pace, TooLargeError } from '../src/chain/pace.js'
import { ApprovalTree, approvalSummary } from '../src/chain/approvals.js'
import {
  CallRefused,
  type RawLog,
  Rpc,
  type Transport,
  httpTransport,
  logJson,
} from '../src/chain/rpc.js'
import { COPY_STEP, DeviceLogs, type LogCopy, type StoredLogs } from '../src/chain/stored-logs.js'
import { ConnectionError, type VaultHistory } from '../src/vault/vault.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { ApprovalService, Organisation } from '../scripts/lib/organisation.js'
import { answer as encoded, callOf, readAnswer } from './double/abi.js'
import { chainOver } from './double/chain.js'
import { IndexedDbDouble } from './double/indexed-db.js'
import { DAY, UNSETTLED, oldNode } from './double/old-node.js'
import { SimulatedVault } from './double/simulated-vault.js'
import { PAYER, USDC, VAULT, prover, verify } from './setup.js'

const FIVE_DAYS = 5 * DAY
type Net = Awaited<ReturnType<typeof network>>

/** A vault with a person, and one payment to them that was approved. */
async function network() {
  let clock = 1_800_000_000
  const vault = new SimulatedVault({ identity: VAULT, verify, now: () => clock++ })
  const chain = chainOver(vault)
  const honest = chain.connect({ sender: chain.as(PAYER) })
  const approvals = await ApprovalService.start(honest, chain.approve, [PAYER])
  const organisation = new Organisation(honest, prover, approvals, PAYER)
  const ana = await WalletSession.create(honest, prover, newPhrase())
  const pay = async (value = USDC) => approvals.review(await organisation.pay(ana.owner, value))
  await pay()
  return { vault, chain, ana, pay, organisation }
}

let net: Net
let db: IndexedDbDouble
let node: ReturnType<typeof oldNode>
beforeAll(async () => {
  net = await network()
})
beforeEach(() => {
  db = new IndexedDbDouble()
  vi.stubGlobal('indexedDB', db)
  node = oldNode(net.chain, FIVE_DAYS)
  // The events of `network` are spread over the past.
  node.places = [10, 700_000, 700_001]
})

const device = () => new DeviceLogs(VAULT, 1)
/** What the app has after it was opened again: nothing but the copy on the device. */
const visit = (stored: StoredLogs = device(), rpc = node.rpc()) =>
  net.chain.connect({ rpc, stored })
const withoutCopy = (rpc = node.rpc()) => net.chain.connect({ rpc })
/** What someone without a copy reads. */
const plain = () => withoutCopy().history()
/** Once whatever is on its way to storage got there. */
const saved = async () => {
  const to = Math.floor((node.height - UNSETTLED) / COPY_STEP) * COPY_STEP
  await expect.poll(async () => (await device().load())?.read).toBe(to)
  return (await device().load()) as LogCopy
}
const records = () => [...db.kept.values()].map((x) => [...x.values()])

describe('a first read', () => {
  it('asks for few pages, and at most four at once', async () => {
    node.delay = 2
    const { log } = await visit().history()
    expect(log.filter((e) => e.kind !== 'admit').map((e) => e.height)).toEqual([10, 700_000])
    expect(log.at(-1)?.kind).toBe('admit')
    expect(node.pages).toHaveLength(Math.ceil(FIVE_DAYS / 50_000))
    expect(node.together).toBe(4)
    const sorted = [...node.pages].sort(([a], [b]) => a - b)
    expect(sorted[0][0]).toBe(1)
    expect(sorted.every(([from], i) => i === 0 || from === sorted[i - 1][1] + 1)).toBe(true)
    expect(sorted.at(-1)?.[1]).toBe(FIVE_DAYS)
  })

  it('puts the pages in order, whichever comes first', async () => {
    const slow: Transport = async (method, params) => {
      const page = params[0] as { fromBlock: string }
      const late = method === 'eth_getLogs' && Number(page.fromBlock) === 1
      if (late) await new Promise((done) => setTimeout(done, 30))
      return node.transport(method, params)
    }
    const read = await withoutCopy(new Rpc(slow, 50_000)).history()
    expect(read).toEqual(await plain())
  })
})

describe('coming back', () => {
  it('reads only what is new', async () => {
    const first = await visit().history()
    await saved()
    node.clear()
    const second = await visit().history()
    expect(second).toEqual(first)
    // From a block that is the same for everyone who comes back, and doesn't tell them apart.
    expect(node.pages).toEqual([[2_150_001, FIVE_DAYS]])
    expect(node.asked.length).toBeLessThan(10)
  })

  it('finds what happened since, and keeps it once it is settled', async () => {
    const own = await network()
    node = oldNode(own.chain, FIVE_DAYS)
    node.places = [10, 700_000, 700_001]
    const open = () => own.chain.connect({ rpc: node.rpc(), stored: device() })
    const page = open()
    await page.history()
    await saved()
    node.height += 100
    await own.pay()
    const { log } = await page.history()
    expect(log.filter((e) => e.kind === 'deposit')).toHaveLength(2)
    expect((await device().load())?.logs.some((l) => l.blockNumber === node.height)).toBe(false)
    const event = node.height
    node.height += UNSETTLED + COPY_STEP
    await page.history()
    const copy = await saved()
    expect(copy.logs.some((l) => l.blockNumber === event)).toBe(true)
    node.clear()
    const back = await open().history()
    expect(back).toEqual(await own.chain.connect({ rpc: node.rpc() }).history())
    expect(back.log).toEqual(log)
  })

  it('leaves the same on the device whoever the visitor is', async () => {
    const stranger = visit()
    await stranger.history()
    await saved()
    const theirs = records()
    db.kept.clear()
    const mine = await network()
    node = oldNode(mine.chain, FIVE_DAYS)
    node.places = [10, 700_000, 700_001]
    const session = await WalletSession.create(
      mine.chain.connect({ rpc: node.rpc(), stored: device() }),
      prover,
      newPhrase()
    )
    await session.view()
    await saved()
    const ofPerson = records()
    db.kept.clear()
    await mine.chain.connect({ rpc: node.rpc(), stored: device() }).history()
    await saved()
    expect(ofPerson).toEqual(records())
    expect(theirs[0]).toHaveLength(ofPerson[0].length)
    const text = JSON.stringify((ofPerson[0][0] as { logs: string }).logs)
    // Settled blocks only, so nothing of the registration just made.
    expect(text).not.toContain(session.owner.toString(16))
  })

  it('writes seldom while nothing happens', async () => {
    const add = vi.fn(async () => true)
    const page = visit({ load: async () => undefined, add })
    await page.history()
    for (let i = 0; i < 5; i++) {
      node.height += 25
      await page.history()
    }
    expect(add).toHaveBeenCalledOnce()
    node.height += COPY_STEP
    await page.history()
    await expect.poll(() => add.mock.calls.length).toBe(2)
  })
})

describe('a copy that is wrong', () => {
  /** A good copy, changed and with its sums right, as if the node had lied then. */
  async function copyWith(change: (copy: LogCopy) => Partial<LogCopy>) {
    await visit().history()
    const copy = await saved()
    const { logs, read, hash } = { ...copy, ...change(copy) }
    await device().add({ from: 1, to: read, hash, logs }, true)
  }
  const cases: [string, (copy: LogCopy) => Partial<LogCopy>][] = [
    ['lacks a log', ({ logs }) => ({ logs: logs.slice(1) })],
    ['lacks the end of a payment', ({ logs }) => ({ logs: logs.slice(0, 2) })],
    [
      'has an altered envelope',
      ({ logs }) => ({
        logs: logs.map((l) => ({ ...l, data: l.data.replace(/^(.{400}).(.)/, '$1$2$2') })),
      }),
    ],
    [
      'has data that is not an event',
      ({ logs }) => ({ logs: logs.map((l) => ({ ...l, data: '0x' })) }),
    ],
    ['has a log twice', ({ logs }) => ({ logs: [logs[0], ...logs] })],
    ['ends in another branch', () => ({ hash: '77'.repeat(32) })],
    ['is ahead of the chain', () => ({ read: FIVE_DAYS + 9 })],
  ]
  it.each(cases)('is read again and replaced when it %s', async (_, change) => {
    await copyWith(change)
    node.clear()
    expect(await visit().history()).toEqual(await plain())
    expect(node.pages.some(([from]) => from === 1)).toBe(true)
    await expect.poll(async () => (await device().load())?.logs.length).toBe(4)
    await saved()
    node.clear()
    await visit().history()
    expect(node.pages).toHaveLength(1)
  })

  it('is read again when the piece itself is damaged', async () => {
    await visit().history()
    await saved()
    for (const pieces of db.kept.values()) {
      for (const [key, piece] of pieces) pieces.set(key, { ...(piece as object), logs: '[' })
    }
    expect(await visit().history()).toEqual(await plain())
    await saved()
  })

  it('outlives a node that lies', async () => {
    await visit().history()
    await saved()
    const before = records()
    const liar: Transport = async (method, params) => {
      const answer = await node.transport(method, params)
      const asked = method === 'eth_call' && callOf((params[0] as { data: string }).data).name
      if (asked !== 'summary') return answer
      const said = readAnswer('summary', answer as string)
      return encoded('summary', { ...said, deliveredHash: '0x' + '11'.repeat(32) })
    }
    const bent: Transport = async (method, params) => {
      const answer = await node.transport(method, params)
      const logs = method === 'eth_getLogs' && (answer as object[])
      return logs ? logs.slice(1) : answer
    }
    await expect(visit(device(), new Rpc(liar, 50_000)).history()).rejects.toThrow(WalletError)
    // Without a copy to go by, one that leaves logs out is found out too, and nothing is written.
    const other = { load: async () => undefined, add: vi.fn(async () => true) }
    await expect(visit(other, new Rpc(bent, 50_000)).history()).rejects.toThrow(WalletError)
    expect(other.add).not.toHaveBeenCalled()
    expect(records()).toEqual(before)
    // The pages that were on their way still come.
    await new Promise((done) => setTimeout(done, 50))
    node.clear()
    await visit().history()
    expect(node.pages).toHaveLength(1)
  })
})

describe('storage that fails', () => {
  it('changes nothing for the person, and is not tried again', async () => {
    for (const trouble of ['blocked', 'full', 'silent'] as const) {
      db.trouble = trouble
      const page = visit(new DeviceLogs(VAULT, 1, 10))
      expect(await page.history()).toEqual(await plain())
    }
    const add = vi.fn(async () => {
      throw new Error('full')
    })
    const page = visit({ load: async () => undefined, add })
    await page.history()
    node.height += 20_000
    await page.history()
    expect(add).toHaveBeenCalledOnce()
  })
})

describe('a chain that changes branch', () => {
  it('is read again, and the copy only has what was settled', async () => {
    const page = visit()
    await page.history()
    await saved()
    node.branch = { from: FIVE_DAYS - 10, name: '88' }
    node.height += 5
    node.clear()
    const again = await page.history()
    // Only since the last settled block that it kept.
    expect(node.pages).toEqual([[2_150_001, node.height]])
    expect(again).toEqual(await plain())
    // A new visit has nothing to throw away.
    await saved()
    node.branch = { from: node.height - 10, name: '99' }
    node.clear()
    expect(await visit().history()).toBeDefined()
    expect(node.pages).toHaveLength(1)
  })

  it('goes back to what was settled after one wrong answer, also without storage', async () => {
    let wrong = false
    const bent: Transport = async (method, params) => {
      const answer = await node.transport(method, params)
      // Its logs are behind its calls, for once.
      if (method !== 'eth_getLogs' || !wrong) return answer
      wrong = false
      return []
    }
    for (const stored of [undefined, device()]) {
      const own = await network()
      node = oldNode(own.chain, FIVE_DAYS)
      node.places = [10, 700_000, 700_001]
      const page = own.chain.connect({ rpc: new Rpc(bent, 50_000), stored })
      await page.history()
      await new Promise((done) => setTimeout(done, 50))
      node.height += 25
      await own.pay()
      wrong = true
      node.clear()
      const { log } = await page.history()
      expect(log.filter((e) => e.kind === 'deposit')).toHaveLength(2)
      expect(node.pages.map(([from]) => from)).toEqual([FIVE_DAYS + 1, 2_150_001])
    }
  })

  it('does not let an old write pass for a new one', async () => {
    let finish = (_: boolean) => {}
    const add = vi.fn<StoredLogs['add']>(() => new Promise((done) => (finish = done)))
    const page = visit({ load: async () => undefined, add })
    await page.history()
    await expect.poll(() => add.mock.calls.length).toBe(1)
    node.branch = { from: 1, name: '88' }
    await page.history()
    expect(add).toHaveBeenCalledOnce()
    finish(true)
    await new Promise((done) => setTimeout(done, 0))
    await page.history()
    await expect.poll(() => add.mock.calls.length).toBe(2)
    // All of it, because what was written first is from the other branch.
    const [more, replace] = add.mock.calls[1]
    expect([more.from, more.logs.length, replace]).toEqual([1, 4, true])
    expect(more.hash.slice(0, 2)).toBe('88')
  })
})

describe('a node with limits', () => {
  it('gets smaller pages once it refuses one for its size', async () => {
    node.height = 400_000
    node.places = [10, 300_000, 300_001]
    node.most = 10_000
    const { log } = await visit().history()
    expect(log).toEqual((await plain()).log)
    node.clear()
    await withoutCopy().history()
    const good = node.pages.filter(([from, to]) => to - from < 10_000)
    const refused = node.pages.length - good.length
    good.sort(([a], [b]) => a - b)
    expect(good.every(([from], i) => from === (good[i - 1]?.[1] ?? 0) + 1)).toBe(true)
    // Only the pages that were under way hear it first hand.
    expect(refused).toBeLessThanOrEqual(16)
  })

  it('gets large pages again after a stretch it could not give at once', async () => {
    const sizes: number[] = []
    const dense: Transport = async (method, params) => {
      if (method !== 'eth_getLogs') return node.transport(method, params)
      const { fromBlock, toBlock } = params[0] as Record<string, string>
      const size = Number(toBlock) - Number(fromBlock) + 1
      if (Number(fromBlock) < 1_000 && size > 250) throw new TooLargeError()
      sizes.push(size)
      return node.transport(method, params)
    }
    expect(await withoutCopy(new Rpc(dense, 1_000)).history()).toEqual(await plain())
    expect(sizes).toContain(250)
    expect(sizes.at(-2)).toBe(1_000)
  })

  it('is given up when it refuses a single block', async () => {
    node.height = 20_000
    node.most = 0
    await expect(visit().history()).rejects.toEqual(new ConnectionError())
    expect(node.pages.length).toBeLessThan(100)
  })

  const quick = (transport: Transport = node.transport) => new Rpc(transport, 50_000, new Pace(1))

  it('is asked for fewer pages at once when it is busy, and for more again later', async () => {
    const pace = new Pace(0)
    const { signal } = new AbortController()
    pace.slower()
    expect(pace.together).toBe(2)
    await pace.ready(signal)
    pace.slower()
    pace.slower()
    expect(pace.together).toBe(1)
    await pace.ready(signal)
    const seen = Array.from({ length: 80 }, () => (pace.answered(), pace.together))
    expect([seen[14], seen[15], seen[31], seen[47], seen[79]]).toEqual([1, 2, 3, 4, 4])
  })

  it('counts as busy when it stops answering in the middle of a long read', async () => {
    let pages = 0
    const cut: Transport = async (method, params) => {
      if (method === 'eth_getLogs' && [20, 21, 22].includes(++pages)) throw new NoAnswerError()
      return node.transport(method, params)
    }
    expect(await withoutCopy(quick(cut)).history()).toEqual(await plain())
    // At the start it is no connection, and the person hears so at once.
    let asked = 0
    const offline: Transport = async () => {
      asked++
      throw new NoAnswerError()
    }
    const read = withoutCopy(new Rpc(offline, 50_000)).history()
    await expect(read).rejects.toEqual(new ConnectionError())
    expect(asked).toBeLessThan(5)
  })

  it('waits when any part of a read is put off', async () => {
    node.busy = 3
    expect(await withoutCopy(quick()).history()).toEqual(await plain())
  })

  it('is given up when it is always busy', async () => {
    node.busy = Infinity
    await expect(withoutCopy(quick()).history()).rejects.toEqual(new ConnectionError())
    expect(node.asked.length).toBeLessThanOrEqual(10)
  })

  it('is not waited for after the read is over', async () => {
    node.busy = Infinity
    const rpc = new Rpc(node.transport, 50_000, new Pace(60_000))
    const start = performance.now()
    const read = net.chain.connect({ rpc, readTime: 30 }).history()
    await expect(read).rejects.toEqual(new ConnectionError())
    expect(performance.now() - start).toBeLessThan(5_000)
  })

  it('pauses longer each time, and not at all once it answers', async () => {
    const timer = vi.spyOn(globalThis, 'setTimeout')
    const pace = new Pace(20)
    const { signal } = new AbortController()
    const pauses = async () => {
      timer.mockClear()
      await pace.ready(signal)
      return timer.mock.calls.reduce((sum, [, ms]) => sum + (ms ?? 0), 0)
    }
    expect(await pauses()).toBe(0)
    const waits: number[] = []
    for (let i = 0; i < 3; i++) {
      pace.slower()
      pace.slower() // the same moment, so it counts once
      waits.push(await pauses())
    }
    timer.mockRestore()
    waits.forEach((ms, i) => {
      expect(ms).toBeGreaterThan(20 * 2 ** i - 5)
      expect(ms).toBeLessThan(20 * 2 ** i * 1.25 + 5)
    })
    pace.answered()
    pace.slower()
    const before = performance.now()
    await pace.ready(signal)
    expect(performance.now() - before).toBeLessThan(60)
  })
})

describe('what a node says over HTTP', () => {
  const ask = (body: unknown, status = 200, method = 'eth_getLogs') =>
    httpTransport(
      '/',
      (async () =>
        new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as never
    )(method, []).then(
      () => 'answer',
      (err: Error) => err.constructor.name
    )
  const error = (message: unknown, code = -32000) => ({ error: { code, message } })

  it('is taken for what it means, in the words of each provider', async () => {
    for (const message of [
      'exceed maximum block range: 50000',
      'query returned more than 10000 results',
      'eth_getLogs is limited to a 10,000 range',
      'Log response size exceeded. You can make eth_getLogs requests with up to a 2K block range',
      'block range is too wide',
      'query timeout exceeded',
      'Max range: 3500',
      'block range greater than 10000',
    ]) {
      expect(await ask(error(message))).toBe('TooLargeError')
      // Only a page of logs can be made smaller.
      expect(await ask(error(message), 200, 'eth_call')).toBe('ConnectionError')
    }
    for (const message of [
      'daily request count exceeded, request rate limited',
      'Your app has exceeded its compute units per second capacity',
      'Too Many Requests',
      'limit exceeded',
      'You have exceeded the limit of requests',
      'eth_getLogs request limit exceeded',
      'compute units exceeded',
    ]) {
      expect(await ask(error(message))).toBe('BusyError')
      expect(await ask(error(message), 200, 'eth_call')).toBe('BusyError')
    }
    for (const message of [
      'block range extends beyond current head block: requested 100000004, head 79958371',
      'header not found',
      'invalid block range',
      'out of gas: gas limit reached',
      undefined,
      5,
    ]) {
      expect(await ask(error(message))).toBe('ConnectionError')
    }
    expect(await ask(error('no', -32005))).toBe('BusyError')
    expect(await ask('<html>slow down</html>', 429)).toBe('BusyError')
    expect(await ask('<html>too much</html>', 413)).toBe('TooLargeError')
    expect(await ask('<html>')).toBe('NoAnswerError')
    const refusal = { error: { data: '0x1234', message: 'execution reverted' } }
    expect(await ask(refusal, 200, 'eth_call')).toBe(CallRefused.name)
  })
})

describe('a check every few seconds', () => {
  it('gives the same list while nothing changes, and the same events when something does', async () => {
    const own = await network()
    node = oldNode(own.chain, FIVE_DAYS)
    node.places = [10, 700_000, 700_001]
    const page = own.chain.connect({ rpc: node.rpc() })
    const first = await page.history()
    node.height += 25
    const second = await page.history()
    expect(second.log).toBe(first.log)
    expect(second.asOf).toBeGreaterThan(first.asOf)
    node.height += 25
    await own.pay()
    const third: VaultHistory = await page.history()
    expect(third.log).toHaveLength(5)
    expect(third.log[0]).toBe(first.log[0])
    expect(third.log[1]).toBe(first.log[1])
    expect(third).toEqual(await own.chain.connect({ rpc: node.rpc() }).history())
  })

  it('takes no approval that changed', async () => {
    let leaves = [...net.chain.leaves]
    const page = net.chain.connect({ rpc: node.rpc(), approvals: async () => leaves })
    const admitted = async () => (await page.history()).log.filter((e) => e.kind === 'admit')
    expect(await admitted()).toHaveLength(1)
    leaves = [5n]
    expect(await admitted()).toHaveLength(0)
    leaves = [...net.chain.leaves]
    expect(await admitted()).toHaveLength(1)
  })

  it('sums up a list of approvals as from nothing, however it changes', () => {
    const tree = new ApprovalTree()
    const lists = [[], [7n], [7n, 8n, 9n], [7n, 8n, 9n], [7n, 8n], [1n, 8n, 9n, 10n], []]
    for (const list of lists) expect(tree.summary(list)).toEqual(approvalSummary(list))
    const good = [1n, 2n, 3n]
    tree.summary(good)
    expect(() => tree.summary([...good, 4n, -1n])).toThrow(WalletError)
    expect(tree.summary([...good, 4n])).toEqual(approvalSummary([...good, 4n]))
    expect(tree.summary(good).root).toBe(new Trees().asp.size ? 0n : approvalSummary(good).root)
  })
})

it('writes a log in the form it reads', async () => {
  const { logs } = await (async () => {
    await visit().history()
    return saved()
  })()
  const again = logs.map((x: RawLog) => logJson(x))
  const rpc = new Rpc(async () => again, 1e9)
  const { value } = await rpc.pages(VAULT.vault, 1, 1e9).next()
  expect(value?.logs).toEqual(logs)
})

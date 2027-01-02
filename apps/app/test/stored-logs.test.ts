// SPDX-License-Identifier: GPL-3.0-or-later
// The copy of the public logs on the device: what goes in it, and what comes out of a bad one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { digest } from '@galeon/wallet-core'
import type { RawLog } from '../src/chain/rpc.js'
import { COPY_STEP as STEP, DeviceLogs } from '../src/chain/stored-logs.js'
import { IndexedDbDouble } from './double/indexed-db.js'

const VAULT = { chain: 31337n, vault: 0x101n }
const NAME = 'galeon-public-logs/31337/0x0000000000000000000000000000000000000101'
const START = 100
const hash = (n: number) => n.toString(16).padStart(64, '0')
const log = (blockNumber: number, index = 0): RawLog => ({
  address: '0x0000000000000000000000000000000000000101',
  topics: ['0x' + 'aa'.repeat(32)],
  data: '0x0102',
  ...{ blockNumber, blockHash: hash(blockNumber), tx: 'bc'.repeat(32), index },
})
const blocks = (from: number, to: number, logs: readonly RawLog[] = []) => ({
  ...{ from, to, hash: hash(to), logs },
})

let db: IndexedDbDouble
let device: DeviceLogs
beforeEach(() => {
  db = new IndexedDbDouble()
  vi.stubGlobal('indexedDB', db)
  device = new DeviceLogs(VAULT, START)
})
afterEach(() => void vi.unstubAllGlobals())

const pieces = () => [...(db.kept.get(NAME)?.values() ?? [])] as Record<string, unknown>[]

describe('the copy on the device', () => {
  it('gives back what was added, in few pieces', async () => {
    expect(await device.load()).toBeUndefined()
    const early = [log(150), log(150, 1)]
    expect(await device.add(blocks(100, STEP, early), true)).toBe(true)
    expect(await device.add(blocks(STEP + 1, 2 * STEP), false)).toBe(true)
    const many = Array.from({ length: 250 }, (_, i) => log(2 * STEP + 1, i))
    expect(await device.add(blocks(2 * STEP + 1, 3 * STEP, many), false)).toBe(true)
    expect(pieces()).toHaveLength(1)
    // That one is full, so what comes next starts another.
    const late = [log(4 * STEP)]
    expect(await device.add(blocks(3 * STEP + 1, 4 * STEP, late), false)).toBe(true)
    expect(pieces().map((p) => [p.from, p.to])).toEqual([
      [100, 3 * STEP],
      [3 * STEP + 1, 4 * STEP],
    ])
    const all = [...early, ...many, ...late]
    const whole = { logs: all, read: 4 * STEP, hash: hash(4 * STEP) }
    expect(await new DeviceLogs(VAULT, START).load()).toEqual(whole)
    await device.add(blocks(100, STEP, [log(110)]), true)
    expect(await device.load()).toEqual({ logs: [log(110)], read: STEP, hash: hash(STEP) })
  })

  it('does not show in how many visits it was made', async () => {
    const end = 12 * STEP
    const logs = Array.from({ length: 700 }, (_, i) => log(100 + i * 850, i))
    await device.add(blocks(100, end, logs), true)
    const once = pieces()
    expect(once.length).toBeGreaterThan(2)
    for (const visits of [
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      [5, 12],
      [3, 4, 11, 12],
    ]) {
      db.kept.clear()
      let from = 100
      for (const to of visits.map((n) => n * STEP)) {
        const some = logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to)
        await device.add(blocks(from, to, some), from === 100)
        from = to + 1
      }
      expect(pieces().sort((a, b) => Number(a.from) - Number(b.from))).toEqual(once)
    }
  })

  it('has the fields of a public log and nothing else', async () => {
    const more = { ...log(150), owner: 'ana' }
    await device.add(blocks(100, 200, [more]), true)
    const [piece] = pieces()
    expect(Object.keys(piece).sort()).toEqual(['from', 'hash', 'logs', 'sum', 'to'])
    const [kept] = JSON.parse(piece.logs as string) as object[]
    const fields = ['address', 'topics', 'data', 'blockNumber', 'blockHash']
    expect(Object.keys(kept)).toEqual([...fields, 'transactionHash', 'logIndex'])
  })

  it('is as good as none when anything in it changed', async () => {
    const many = Array.from({ length: 200 }, (_, i) => log(150, i))
    await device.add(blocks(100, STEP, many), true)
    await device.add(blocks(STEP + 1, 2 * STEP, [log(STEP + 50)]), false)
    const good = new Map(db.kept.get(NAME))
    expect(good.size).toBe(2)
    expect(await device.load()).toBeDefined()
    const [first, second] = pieces()
    const bad: [number, unknown][] = [
      [100, undefined],
      [100, { ...first, to: 199 }],
      [100, { ...first, logs: '[]' }],
      ...[{ to: -5 }, { to: 1.5 }, { hash: '5' }].map((change): [number, unknown] => {
        const piece = { ...second, ...change } as Record<string, unknown>
        const { from, to, hash: last, logs } = piece
        return [STEP + 1, { ...piece, sum: digest([NAME, from, to, last, logs] as never) }]
      }),
      [100, { ...first, logs: (first.logs as string).replace('0x0102', '0x0103') }],
      [STEP + 1, { ...second, hash: hash(299) }],
      [STEP + 1, { ...second, to: 3 * STEP }],
      [STEP + 1, { ...second, sum: first.sum }],
      [STEP + 1, { from: STEP + 1 }],
      [STEP + 1, null],
    ]
    for (const [key, value] of bad) {
      const records = new Map(good)
      if (value === undefined) records.delete(key)
      else records.set(key, value)
      db.kept.set(NAME, records)
      expect(await device.load()).toBeUndefined()
    }
    // Nothing is added to a damaged piece either, or its sum would be right again.
    db.kept.set(NAME, new Map([...good, [STEP + 1, { ...second, logs: '[]' }]]))
    expect(await device.add(blocks(2 * STEP + 1, 3 * STEP, [log(2 * STEP + 50)]), false)).toBe(
      false
    )
    expect(await device.load()).toBeUndefined()
  })

  it('is for one vault, from its first block', async () => {
    await device.add(blocks(100, 200, [log(150)]), true)
    expect(await new DeviceLogs(VAULT, START + 1).load()).toBeUndefined()
    const other = { ...VAULT, vault: 0x102n }
    db.kept.set(NAME.replace('101', '102'), new Map(db.kept.get(NAME)))
    expect(await new DeviceLogs(other, START).load()).toBeUndefined()
    const chain = { ...VAULT, chain: 1n }
    db.kept.set(NAME.replace('31337', '1'), new Map(db.kept.get(NAME)))
    expect(await new DeviceLogs(chain, START).load()).toBeUndefined()
  })

  it('takes the place of the copies of earlier vaults, and of nothing else', async () => {
    db.kept.set('galeon-public-logs/1/0x05', new Map())
    db.kept.set('another', new Map())
    await device.add(blocks(100, 200), true)
    expect([...db.kept.keys()].sort()).toEqual(['another', NAME])
  })

  it('takes what two open pages add, without gaps or repeats', async () => {
    const other = new DeviceLogs(VAULT, START)
    await device.add(blocks(100, 200, [log(150)]), true)
    await other.add(blocks(201, 300, [log(250)]), false)
    // The first page doesn't know, and has blocks that the other one added.
    expect(await device.add(blocks(201, 280, [log(250)]), false)).toBe(true)
    expect(await device.add(blocks(201, 400, [log(250), log(350)]), false)).toBe(true)
    const logs = [log(150), log(250), log(350)]
    expect(await device.load()).toEqual({ logs, read: 400, hash: hash(400) })
    expect(await device.add(blocks(500, 600), false)).toBe(false)
    db.kept.clear()
    expect(await device.add(blocks(401, 500), false)).toBe(false)
    expect(await device.load()).toBeUndefined()
  })
})

describe('storage that does not work', () => {
  it('is as if there were none', async () => {
    db.trouble = 'blocked'
    expect(await device.load()).toBeUndefined()
    expect(await device.add(blocks(100, 200), true)).toBe(false)
    vi.stubGlobal('indexedDB', undefined)
    expect(await device.load()).toBeUndefined()
    expect(await device.add(blocks(100, 200), true)).toBe(false)
  })

  it('keeps what it had when there is no room for more', async () => {
    await device.add(blocks(100, 200, [log(150)]), true)
    const before = await device.load()
    db.trouble = 'full'
    expect(await device.add(blocks(201, 300, [log(250)]), false)).toBe(false)
    expect(await device.add(blocks(100, 300), true)).toBe(false)
    db.trouble = undefined
    expect(await device.load()).toEqual(before)
  })

  it('is not waited for when it does not answer', async () => {
    db.trouble = 'silent'
    const start = performance.now()
    expect(await new DeviceLogs(VAULT, START, 20).load()).toBeUndefined()
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe('asking the browser to keep it', () => {
  const persist = vi.fn(async () => true)
  const browser = (change: object, state = 'prompt', persisted = false) => {
    persist.mockClear()
    vi.stubGlobal('navigator', {
      storage: { persist, persisted: async () => persisted },
      permissions: { query: async () => ({ state }) },
      ...change,
    })
    return new DeviceLogs(VAULT, START)
  }

  it('happens once, and only where the person is not asked', async () => {
    const chromium = browser({ userAgentData: {} })
    await chromium.add(blocks(100, 200), true)
    await chromium.add(blocks(201, 300), false)
    expect(persist).toHaveBeenCalledOnce()
    await browser({}, 'granted').add(blocks(100, 200), true)
    expect(persist).toHaveBeenCalledOnce()
    await browser({}).add(blocks(100, 200), true)
    expect(persist).not.toHaveBeenCalled()
    await browser({ userAgentData: {} }, 'granted', true).add(blocks(100, 200), true)
    expect(persist).not.toHaveBeenCalled()
  })
})

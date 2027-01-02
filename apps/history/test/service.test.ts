// SPDX-License-Identifier: GPL-3.0-or-later
import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { type WalletEvent, PIECE_EVENTS, pieceName, tailName } from '@galeon/wallet-core'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TAIL_EVENTS } from '../src/follower.js'
import { KEPT_MS } from '../src/service.js'
import { ConnectionError, galeonVault } from '../src/vault.js'
import { IDENTITY, START, TestChain, generated } from './chain.js'
import { eventsOf, headOf, serviceOver, temporary } from './helpers.js'

let some: WalletEvent[]
let many: WalletEvent[]
beforeAll(async () => {
  many = await generated(60, 2 * PIECE_EVENTS + 200)
  some = many.slice(0, 60)
})
const chainOf = (events: readonly WalletEvent[]) => new TestChain().grow(events)
const down = () => {
  throw new ConnectionError()
}

type Logs = { blockNumber: string; data: string; topics: string[] }[]

describe('what it publishes', () => {
  it('has the same events as reading the chain', async () => {
    const chain = chainOf(many).settle(400)
    const { service, lines } = await serviceOver(chain, await temporary())
    expect(await service.poll()).toBe(true)
    const events = await eventsOf(service, chain)
    expect(events).toEqual(await chain.direct())
    expect(events).toEqual(chain.events)
    const kinds = new Set(events.map((e) => e.kind))
    expect(kinds).toEqual(new Set(['key', 'deposit', 'transact_1x1', 'exit']))
    expect(lines).toEqual([`history: serving ${many.length} events up to block ${chain.latest}`])
  })

  it('seals only settled blocks, and cuts them in the same places whenever it reads', async () => {
    const chain = chainOf(many)
    const a = await serviceOver(chain, await temporary())
    await a.service.poll()
    expect(headOf(a.service, chain)).toMatchObject({ full: [], tail: { count: many.length } })
    for (const at of [START + 100, START + 390, START + 391, chain.latest]) {
      chain.settle(at)
      await a.service.poll()
      const settled = chain.events.filter((e) => e.height <= at).length
      expect(headOf(a.service, chain).full).toHaveLength(Math.floor(settled / PIECE_EVENTS))
      expect(await eventsOf(a.service, chain)).toEqual(chain.events)
    }
    const b = await serviceOver(chain, await temporary(), { logRange: 7 })
    await b.service.poll()
    expect(b.service.head).toBe(a.service.head)
  })

  it('works for a vault where nothing has happened yet', async () => {
    const chain = new TestChain()
    chain.blocks.push({ number: START, hash: 'ab'.repeat(32), events: [] })
    for (const finalized of [START - 5, START]) {
      const folder = await temporary()
      const { service } = await serviceOver(chain.settle(finalized), folder)
      expect(await service.poll()).toBe(true)
      expect(headOf(service, chain)).toMatchObject({ full: [], compact: [], tail: null })
      const again = await serviceOver(chain, folder)
      expect(again.service.head).toBe(service.head)
      expect(await again.service.poll()).toBe(true)
      expect(again.lines).toEqual([`history: serving 0 events up to block ${START}`])
    }
  })

  it('stays some blocks behind, but never before a settled one', async () => {
    const chain = chainOf(some)
    const { service } = await serviceOver(chain, await temporary(), { blocksBehind: 5 })
    await service.poll()
    expect(headOf(service, chain).block.number).toBe(chain.latest - 5)
    expect(service.health).toMatchObject({ ok: true, blocksBehind: 5, secondsBehind: 10 })
    chain.settle()
    await service.poll()
    expect(headOf(service, chain).block.number).toBe(chain.latest)
  })

  it('ends at an earlier block when too much is unsettled', async () => {
    // Exits are cheap, and only their number matters here.
    const extra = many.filter((e) => e.kind === 'exit')
    const lots = [...many, ...extra, ...extra].map((e, i) =>
      e.kind === 'exit' ? { ...e, nullifier: BigInt(i) + 1n } : e
    )
    const chain = chainOf(lots)
    expect(lots.length).toBeGreaterThan(TAIL_EVENTS)
    const { service } = await serviceOver(chain, await temporary(), { logRange: 100 })
    chain.asked = []
    expect(await service.poll()).toBe(true)
    // It stops asking once it has enough.
    const asked = chain.asked.filter(([method]) => method === 'eth_getLogs').length
    expect(asked).toBeLessThan((chain.latest - START) / 100)
    const { tail, block } = headOf(service, chain)
    expect(tail!.count).toBeLessThanOrEqual(TAIL_EVENTS)
    expect(tail!.count).toBeGreaterThan(TAIL_EVENTS - 6)
    expect(await eventsOf(service, chain)).toEqual(
      chain.events.filter((e) => e.height <= block.number)
    )
    chain.settle()
    await service.poll()
    expect(await eventsOf(service, chain)).toEqual(chain.events)
  })
})

describe('restarts', () => {
  it('serves what it had at once, and reads on from there', async () => {
    const chain = chainOf(many).settle(400)
    const folder = await temporary()
    const before = await serviceOver(chain, folder)
    await before.service.poll()
    chain.lie = down
    const { service, lines } = await serviceOver(chain, folder)
    expect(service.head).toBe(before.service.head)
    expect(await eventsOf(service, chain)).toEqual(chain.events)
    expect(await service.poll()).toBe(false)
    expect(await service.poll()).toBe(false)
    expect(lines).toEqual(['history: nothing new published: no answer from the node'])
    chain.lie = (_m, _p, x) => x
    chain.grow(some).settle(450)
    chain.asked = []
    expect(await service.poll()).toBe(true)
    expect(await eventsOf(service, chain)).toEqual(chain.events)
    const from = chain.asked.flatMap(([method, p]) =>
      method === 'eth_getLogs' ? [Number((p as { fromBlock: string }).fromBlock)] : []
    )
    expect(Math.min(...from)).toBe(401)
  })

  it('starts over when a file is missing or damaged, and ends with the same history', async () => {
    const chain = chainOf(many).settle()
    const folder = await temporary()
    const first = await serviceOver(chain, folder)
    await first.service.poll()
    const { disk, head } = first.service
    const { full, compact, tail } = headOf(first.service, chain)
    const damage = [
      () => rm(disk.path(pieceName(full[0]))),
      () => writeFile(disk.path(pieceName(compact[1])), 'x'),
      () => writeFile(disk.path(tailName(tail!)), new Uint8Array(tail!.length)),
      () => writeFile(disk.path('state.json'), '{"head":'),
      () => writeFile(disk.path('state.json'), 'null'),
      async () => {
        const state = JSON.parse(await readFile(disk.path('state.json'), 'utf8'))
        await writeFile(disk.path('state.json'), JSON.stringify({ ...state, time: 'x' }))
      },
    ]
    for (const harm of damage) {
      await harm()
      const { service } = await serviceOver(chain, folder)
      expect(service.head).toBeUndefined()
      expect(await service.poll()).toBe(true)
      expect(service.head).toBe(head)
      expect(await eventsOf(service, chain)).toEqual(chain.events)
    }
  })

  it('survives being stopped at any write, and a disk that is full', async () => {
    const chain = chainOf(many).settle(480)
    const whole = await serviceOver(chain, await temporary())
    await whole.service.poll()
    // Two pieces of each stream, the tail and the state.
    for (let stop = 0; stop < 6; stop++) {
      const folder = await temporary()
      const { service, lines } = await serviceOver(chain, folder)
      const write = service.disk.write.bind(service.disk)
      let writes = 0
      const failing = vi.spyOn(service.disk, 'write').mockImplementation(async (name, data) => {
        if (writes++ < stop) return write(name, data)
        // Half of it is there, under the name it has until it is whole.
        await writeFile(service.disk.path(`${name}.unfinished`), data.slice(0, data.length >> 1))
        throw Object.assign(new Error('/a/path'), { code: 'ENOSPC' })
      })
      expect(await service.poll()).toBe(false)
      expect(service.head).toBeUndefined()
      expect(lines).toEqual(['history: nothing new published: the disk failed (ENOSPC)'])
      // Another process finds what this one left.
      const next = await serviceOver(chain, folder)
      expect((await readdir(next.service.disk.folder)).join()).not.toMatch(/unfinished/)
      expect(await next.service.poll()).toBe(true)
      expect(next.service.head).toBe(whole.service.head)
      // And this one goes on once there is room.
      failing.mockRestore()
      expect(await service.poll()).toBe(true)
      expect(service.head).toBe(whole.service.head)
      expect(await eventsOf(service, chain)).toEqual(chain.events)
    }
  })

  it('keeps nothing of a write that fails', async () => {
    const { service } = await serviceOver(chainOf(some), await temporary())
    const { disk } = service
    await disk.write('a', 'old')
    await expect(disk.write('a', 5 as unknown as string)).rejects.toThrow()
    expect(await readdir(disk.folder)).toEqual(['a'])
    expect(await readFile(disk.path('a'), 'utf8')).toBe('old')
    // It deletes only files that it writes itself.
    await disk.write(`${'0'.repeat(64)}.bin`, '')
    await disk.keepOnly(new Set())
    expect(await readdir(disk.folder)).toEqual(['a'])
  })

  it('doesn’t take another vault’s history for its own', async () => {
    const chain = chainOf(some).settle()
    const folder = await temporary()
    const { service } = await serviceOver(chain, folder)
    await service.poll()
    const other = new TestChain({ ...IDENTITY, vault: 77n })
    const { service: second } = await serviceOver(other, folder)
    expect(second.head).toBeUndefined()
    await writeFile(second.disk.path('state.json'), await readFile(service.disk.path('state.json')))
    const { service: third } = await serviceOver(other, folder)
    expect(third.head).toBeUndefined()
  })
})

describe('reorganisations', () => {
  it('follows the new branch', async () => {
    const chain = chainOf(many.slice(0, 600)).settle(START + 190)
    const { service } = await serviceOver(chain, await temporary())
    await service.poll()
    const names = headOf(service, chain).full
    // Shorter, longer, with other events, and back to fewer than were there.
    for (const events of [many.slice(600, 610), many.slice(610, 900), many.slice(900, 903)]) {
      chain.reorganise(START + 195, events)
      expect(await service.poll()).toBe(true)
      expect(await eventsOf(service, chain)).toEqual(chain.events)
      expect(headOf(service, chain).full).toEqual(names)
    }
  })

  it('keeps what it serves when a settled block changes, and then reads it all again', async () => {
    const chain = chainOf(many).settle(START + 60)
    const { service, lines } = await serviceOver(chain, await temporary())
    await service.poll()
    const { head } = service
    chain.reorganise(START + 50, many.slice(100, 400))
    expect(await service.poll()).toBe(false)
    expect(service.head).toBe(head)
    expect(await service.poll()).toBe(false)
    expect(lines.at(-1)).toBe('history: nothing new published: a settled block changed')
    expect(await service.poll()).toBe(true)
    expect(await eventsOf(service, chain)).toEqual(chain.events)
  })

  it('doesn’t mix two branches when one replaces the other while it reads', async () => {
    const chain = chainOf(some)
    const { service } = await serviceOver(chain, await temporary())
    chain.lie = (method, _params, result) => {
      if (method !== 'eth_getLogs' || (result as Logs).length < 20) return result
      chain.lie = (_m, _p, x) => x
      chain.reorganise(START + 5, many.slice(60, 200))
      return result
    }
    expect(await service.poll()).toBe(false)
    expect(service.head).toBeUndefined()
    expect(await service.poll()).toBe(true)
    expect(await eventsOf(service, chain)).toEqual(chain.events)
  })
})

describe('a node that lies or fails', () => {
  type Lie = TestChain['lie']
  const logs =
    (change: (logs: Logs) => unknown): Lie =>
    (method, _params, x) =>
      method === 'eth_getLogs' && (x as Logs).length ? change(x as Logs) : x
  const blocks =
    (change: (block: Record<string, string>, name: unknown) => unknown): Lie =>
    (method, [name], x) =>
      method === 'eth_getBlockByNumber' && x ? change(x as Record<string, string>, name) : x
  const flip = (hex: string, at = hex.length - 1) =>
    hex.slice(0, at) + (hex[at] === '0' ? '1' : '0') + hex.slice(at + 1)
  const isNote = (log: Logs[number], all: Logs) =>
    log.data.length === Math.max(...all.map((x) => x.data.length))

  const lies: Record<string, Lie> = {
    'leaves out the last log': logs((x) => x.slice(0, -1)),
    'leaves out an event': logs((x) => x.slice(0, -2)),
    'leaves out everything': logs(() => []),
    'repeats a log': logs((x) => [...x, x.at(-1)]),
    'alters an envelope': logs((x) =>
      x.map((log) =>
        isNote(log, x)
          ? {
              ...log,
              data: log.data
                .replace(/0000(?=.{20}$)/, '0001')
                .replace(/(.{200})$/, (end) => flip(end.slice(0, 50)) + end.slice(50)),
            }
          : log
      )
    ),
    'gives a log of another block': logs((x) => x.map((l) => ({ ...l, blockNumber: '0x1' }))),
    'gives logs that don’t decode': logs((x) => x.map((l) => ({ ...l, data: '0x00' }))),
    'has a settled block after the newest': blocks((b, name) =>
      name === 'finalized' ? { ...b, number: '0xffffff' } : b
    ),
    'is far ahead of any chain': blocks((b, name) =>
      name === 'latest' ? { ...b, number: '0xffffffffff' } : b
    ),
    'gives another hash for each block': blocks((b) => ({ ...b, hash: flip(b.hash) })),
    'says something else of the vault': (method, _params, x) =>
      method === 'eth_call' && (x as string).length > 66 ? flip(x as string, 20) : x,
    'gives nothing': () => null,
    breaks: () => {
      throw new Error('https://node.example/key')
    },
  }

  it.each(Object.entries(lies))('publishes nothing new when it %s', async (_name, lie) => {
    const chain = chainOf(some).settle(START + 10)
    const { service, lines } = await serviceOver(chain, await temporary())
    // The first time, and with something published.
    chain.lie = lie
    expect(await service.poll()).toBe(false)
    expect(service.head).toBeUndefined()
    chain.lie = (_m, _p, x) => x
    for (let i = 0; i < 2 && !(await service.poll()); i++);
    const { head } = service
    expect(head).toBeDefined()
    chain.grow(many.slice(60, 90)).settle(START + 30)
    chain.lie = lie
    for (let i = 0; i < 3; i++) expect(await service.poll()).toBe(false)
    expect(service.head).toBe(head)
    chain.lie = (_m, _p, x) => x
    // What it kept from the node may be wrong too. It finds out by itself.
    for (let i = 0; i < 3 && !(await service.poll()); i++);
    expect(await eventsOf(service, chain)).toEqual(chain.events)
    expect(lines.join()).not.toMatch(/https|node\.example|0x/)
  })

  it('says so when the chain is too far ahead for its range', async () => {
    const chain = chainOf(some)
    chain.lie = (method, [name], x) =>
      method === 'eth_getBlockByNumber' && !String(name).startsWith('0x')
        ? { ...(x as object), number: '0xffffffff' }
        : x
    const { service, lines } = await serviceOver(chain, await temporary())
    expect(await service.poll()).toBe(false)
    const reason = 'the chain is too far ahead for HISTORY_LOG_RANGE'
    expect(lines).toEqual([`history: nothing new published: ${reason}`])
  })

  it('doesn’t read another chain', async () => {
    const chain = chainOf(some)
    chain.lie = (method, _params, x) => (method === 'eth_chainId' ? '0x1' : x)
    const { service } = await serviceOver(chain, await temporary())
    expect(await service.poll()).toBe(false)
  })

  it('notices that the vault says it is another one, and keeps the history for a while', async () => {
    const chain = chainOf(some).settle()
    const { service, lines } = await serviceOver(chain, await temporary())
    const other = (method: string, params: readonly unknown[], x: unknown) => {
      const { data } = (params[0] ?? {}) as { data?: string }
      return method === 'eth_call' && data === galeonVault.settings.token.encode()
        ? flip(x as string)
        : x
    }
    await service.poll()
    const { head } = service
    chain.lie = other
    expect(await service.poll()).toBe(false)
    expect(lines.at(-1)).toMatch(/another one/)
    chain.lie = (_m, _p, x) => x
    expect(await service.poll()).toBe(true)
    expect(service.head).toBe(head)
    // Nothing but the vault's own word says which token it is. A reader refuses this head, and the
    // service is right again once the node is.
    chain.lie = other
    for (let i = 0; i < 3; i++) await service.poll()
    expect(service.head).not.toBe(head)
    expect(() => headOf(service, chain)).toThrow('history head')
    chain.lie = (_m, _p, x) => x
    for (let i = 0; i < 3; i++) await service.poll()
    expect(service.head).toBe(head)
  })

  it('waits for a node that is behind what it read', async () => {
    const chain = chainOf(some).settle()
    const { service } = await serviceOver(chain, await temporary())
    await service.poll()
    const { blocks: all } = chain
    chain.blocks = all.slice(0, -3)
    chain.settle()
    expect(await service.poll()).toBe(false)
    chain.blocks = all
    chain.settle()
    expect(await service.poll()).toBe(true)
  })

  it('asks for fewer blocks when a range is too much, and for more again later', async () => {
    const chain = chainOf(some).settle()
    const sizes: number[] = []
    chain.lie = (method, [range], x) => {
      if (method !== 'eth_getLogs') return x
      const { fromBlock, toBlock } = range as Record<string, string>
      sizes.push(Number(toBlock) - Number(fromBlock) + 1)
      if ((x as Logs).length > 20) throw new ConnectionError()
      return x
    }
    const { service } = await serviceOver(chain, await temporary(), { logRange: 16 })
    let polls = 1
    while (!(await service.poll())) polls++
    expect(polls).toBeLessThan(60)
    expect(await eventsOf(service, chain)).toEqual(chain.events)
    expect(Math.min(...sizes)).toBeLessThan(16)
  })
})

describe('files that are no longer current', () => {
  it('keeps an old tail for a while, and then deletes it', async () => {
    const chain = chainOf(some)
    const { service, clock } = await serviceOver(chain, await temporary())
    await service.poll()
    const old = tailName(headOf(service, chain).tail!)
    const next = async (i: number) => {
      chain.grow(many.slice(60 + i, 61 + i))
      await service.poll()
    }
    await next(0)
    expect(service.file(old)).toBeDefined()
    expect(await readdir(service.disk.folder)).toHaveLength(3)
    clock.ms += KEPT_MS
    expect(service.file(old)).toBeUndefined()
    await next(1)
    await next(2)
    expect(await readdir(service.disk.folder)).not.toContain(old)
    expect(service.file('state.json')).toBeUndefined()
  })
})

describe('the health check and the loop', () => {
  it('says how far behind it is', async () => {
    const chain = chainOf(some)
    const { service, clock } = await serviceOver(chain, await temporary())
    const nothing = { ok: false, block: null, blocksBehind: null, secondsBehind: null }
    expect(service.health).toEqual(nothing)
    await service.poll()
    const block = chain.latest
    expect(service.health).toEqual({ ok: true, block, blocksBehind: 0, secondsBehind: 0 })
    clock.ms += 601_000
    expect(service.health).toEqual({ ok: false, block, blocksBehind: 0, secondsBehind: 601 })
  })

  it('goes on until it is stopped, also while it waits or reads', async () => {
    const chain = chainOf(some)
    const { service, lines } = await serviceOver(chain, await temporary())
    const running = service.run()
    await vi.waitFor(() => expect(service.head).toBeDefined())
    const { head } = service
    chain.grow(many.slice(60, 70))
    await vi.waitFor(() => expect(service.head).not.toBe(head))
    service.stop()
    await running
    expect(lines).toHaveLength(2)
    const slow = await serviceOver(chain, await temporary(), { pollMs: 3_600_000 })
    const waiting = slow.service.run()
    await vi.waitFor(() => expect(slow.service.head).toBeDefined())
    slow.service.stop()
    await waiting
    const stopped = await serviceOver(chain, await temporary())
    stopped.service.stop()
    await stopped.service.run()
    expect(await stopped.service.poll()).toBe(false)
    expect(stopped.lines).toEqual([])
  })
})

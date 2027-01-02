// SPDX-License-Identifier: GPL-3.0-or-later
// Checks and scans that carry on from an earlier log have to end like those that start over.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  type VaultState,
  type WalletEvent,
  Trees,
  type WalletKeys,
  deriveKeys,
  rootOf,
  scan,
  summarize,
  treesOf,
  validateHistory,
  vaultStateOf,
  verifyHistory,
} from '../src/index.js'
import type * as Opener from '../src/opener.js'
import { CONFIG, PHRASE, scenario } from './fixture.js'
import { rejection } from './helpers.js'

/** How many envelopes each batch had. Batches of two are the test before a scan. */
const batches = vi.hoisted((): number[] => [])
vi.mock('../src/opener.js', async (load) => {
  const real = await load<typeof Opener>()
  const localOpener: typeof real.localOpener = (x) => ({
    openAll: (view, jobs) => {
      batches.push(jobs.length)
      return real.localOpener(x).openAll(view, jobs)
    },
  })
  return { ...real, localOpener }
})

let log: WalletEvent[]
let keys: WalletKeys

function freeze<T>(x: T): T {
  if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) {
    Object.values(x).forEach(freeze)
    Object.freeze(x)
  }
  return x
}
/** Its approvals at the end, as the app has them, and in the order of a vault. */
const arranged = (events: readonly WalletEvent[]): WalletEvent[] => {
  const rest = events.filter((e) => e.kind !== 'admit')
  const last = rest.at(-1)!
  const { height, tx, index, blockHash, time } = last
  const admits = events
    .filter((e) => e.kind === 'admit')
    .map((e, i) => freeze({ ...e, height, tx, blockHash, time, index: index + 1 + i }))
  return [...rest, ...admits]
}
/** The state that a check from nothing gives. Copies share no work with any other log. */
const stateFrom = (events: readonly WalletEvent[]): VaultState => {
  const copy = structuredClone(events) as WalletEvent[]
  return vaultStateOf(Trees.of(copy), copy)
}
const roots = (t: Trees) =>
  [t.keystore, t.asp, t.state].map((x) => [x.size, rootOf(x), x.leaves.join()])
const verdict = async (events: readonly WalletEvent[], finalState: VaultState) => {
  const run = async () => verifyHistory(CONFIG, events, { finalState })
  return run().then(
    ({ trees }) => roots(trees),
    (err: Error) => String(err)
  )
}

beforeAll(async () => {
  log = freeze(structuredClone((await scenario()).chain.log))
  keys = await deriveKeys(PHRASE, CONFIG)
})

describe('a check that carries on', () => {
  it('ends like one from nothing, at every length and when it goes back', async () => {
    const lengths = [...log.keys()].map((n) => n + 1)
    for (const n of [...lengths, 3, log.length, 1, 7]) {
      const part = log.slice(0, n)
      for (const events of part.some((e) => e.kind !== 'admit') ? [part, arranged(part)] : [part]) {
        const state = stateFrom(events)
        const fresh = structuredClone(events)
        expect(await verdict(events, state)).toEqual(await verdict(fresh, state))
        expect(vaultStateOf(treesOf(events), events)).toEqual(state)
        expect(roots(treesOf(events))).toEqual(roots(Trees.of(fresh)))
      }
    }
  })

  it('hashes nothing again when nothing is new', async () => {
    const events = arranged(log)
    const state = stateFrom(events)
    const first = await verifyHistory(CONFIG, events, { finalState: state })
    const again = await verifyHistory(CONFIG, [...events], { finalState: state })
    expect(again.trees).toBe(first.trees)
    expect(treesOf([...events])).toBe(first.trees)
  })

  it('finds the same fault as one from nothing', async () => {
    const good = arranged(log)
    const state = stateFrom(good)
    const spend = log.find((e) => e.kind === 'transact_1x1')!
    const last = log.at(-1)!
    const after = (e: WalletEvent, change: object) =>
      freeze({ ...e, height: last.height + 1, tx: 'ab'.repeat(32), index: 0, ...change })
    const faults: WalletEvent[][] = [
      [...good.slice(0, 5), ...good.slice(6)],
      [...good, good[2]],
      [...good.slice(0, -1), freeze({ ...good.at(-1)!, final: false })],
      [...log, after(spend, {})],
      [...log, after(spend, { tx: log[0].tx, index: log[0].index })],
      good.map((e, i) => (i === 2 ? freeze({ ...e, vault: 5n }) : e)),
      good.map((e) =>
        e.kind === 'deposit'
          ? freeze({ ...e, envelopes: [e.envelopes[0].replace(/^../, 'ff')] })
          : e
      ),
      good.map((e) => (e.kind === 'admit' ? freeze({ ...e, leaf: 9n }) : e)),
      good.map((e) => (e.kind === 'exit' ? freeze({ ...e, nullifier: 9n }) : e)).slice(0, -1),
    ]
    for (const events of faults) {
      // The good one is known each time.
      expect(await verdict(good, state)).toEqual(roots(Trees.of(good)))
      const bad = await verdict(events, state)
      expect(bad).toMatch(/Error/)
      expect(bad).toBe(await verdict(structuredClone(events), state))
    }
    expect(await verdict(good, state)).toEqual(roots(Trees.of(good)))
    const wrong = { ...state, state: { ...state.state, root: 1n } }
    expect(await verdict(good, wrong)).toMatch('final state')
  })

  it('is for one vault only', async () => {
    const events = arranged(log)
    const finalState = stateFrom(events)
    await verifyHistory(CONFIG, events, { finalState })
    const other = { ...CONFIG, token: CONFIG.token + 1n }
    const reason = await rejection(() => verifyHistory(other, events, { finalState }))
    expect(reason).toBe(await rejection(() => validateHistory(other, events)))
  })

  it('looks again at events that could have changed', async () => {
    const events = structuredClone(log)
    const state = stateFrom(events)
    await verifyHistory(CONFIG, events, { finalState: state })
    const deposit = events.find((e) => e.kind === 'deposit')!
    // Frozen outside only, which isn't enough.
    const at = events.indexOf(deposit)
    events[at] = Object.freeze({ ...deposit, envelopes: [...deposit.envelopes] })
    await verifyHistory(CONFIG, events, { finalState: state })
    ;(events[at] as unknown as { envelopes: string[] }).envelopes[0] = 'ff'
    expect(await verdict(events, state)).toMatch('final state')
  })

  it('never changes the trees of an earlier log', async () => {
    const short = log.slice(0, 10)
    const trees = treesOf(short)
    const before = roots(trees)
    const long = treesOf(log)
    expect(long).not.toBe(trees)
    expect(roots(trees)).toEqual(before)
    // Nor when the log itself grows.
    short.push(...log.slice(10))
    expect(roots(treesOf(short))).toEqual(roots(long))
    expect(roots(trees)).toEqual(before)
  })
})

describe('a copy of trees', () => {
  it('grows on its own', () => {
    for (let n = 0; n <= log.length; n++) {
      const first = Trees.of(log.slice(0, n))
      const before = roots(first)
      const copy = new Trees(first).extend(log.slice(n))
      expect(roots(copy)).toEqual(roots(Trees.of(log)))
      for (const e of log.slice(n)) new Trees(first).apply(e)
      expect(roots(first)).toEqual(before)
    }
  })
})

describe('a scan that carries on', () => {
  it('finds the same as one from nothing', async () => {
    const again = await deriveKeys(PHRASE, CONFIG)
    for (const n of [5, 12, 12, log.length, log.length, 9]) {
      const events = arranged(log.slice(0, n))
      const found = await scan(keys, events)
      expect(found).toEqual(await scan(again, structuredClone(events)))
      expect(summarize(keys, events, found.found)).toEqual(
        summarize(again, structuredClone(events), found.found)
      )
      // Other accounts change what a note means, and not what is in its envelope.
      const accounts = [0xa11cen, ...log.flatMap((e) => (e.kind === 'deposit' ? [e.funder] : []))]
      expect(await scan(keys, events, { accounts })).toEqual(
        await scan(again, structuredClone(events), { accounts })
      )
    }
  })

  it('opens only what is new, and nothing when nothing is', async () => {
    const fresh = await deriveKeys(PHRASE, CONFIG)
    const envelopes = (n: number) =>
      log.slice(0, n).flatMap((e) => ('envelopes' in e ? e.envelopes : []))
    const batchesOf = async (events: WalletEvent[]) => {
      batches.length = 0
      await scan(fresh, events)
      return [...batches]
    }
    const [some, all] = [envelopes(12).length, envelopes(log.length).length]
    expect(all).toBeGreaterThan(some)
    expect(await batchesOf(arranged(log.slice(0, 12)))).toEqual([2, some])
    expect(await batchesOf(arranged(log.slice(0, 12)))).toEqual([])
    expect(await batchesOf(arranged(log))).toEqual([2, all - some])
    expect(await batchesOf(arranged(log))).toEqual([])
    expect(await batchesOf(structuredClone(log))).toEqual([2, all])
  })

  it('keeps nothing of another key or another opener', async () => {
    const events = arranged(log)
    const mine = await scan(keys, events)
    expect(mine.found.length).toBeGreaterThan(0)
    const other = await deriveKeys(PHRASE, CONFIG, { index: 2 })
    expect((await scan(other, events)).found).toEqual([])
    const broken = { openAll: async () => [] }
    expect(await rejection(() => scan(keys, events, { opener: broken }))).toBe('opener')
    expect(await scan(keys, events)).toEqual(mine)
  })
})

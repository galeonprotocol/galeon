// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type ProgressStore,
  type RestoreProgress,
  type TransactEvent,
  type VaultState,
  type WalletEvent,
  MemoryProgressStore,
  Trees,
  validateHistory,
  vaultStateOf,
  verifyHistory,
} from '../src/index.js'
import { CONFIG, scenario } from './fixture.js'
import { rejection } from './helpers.js'

let log: WalletEvent[]
let vault: VaultState

beforeAll(async () => {
  log = (await scenario()).chain.log
  vault = vaultStateOf(Trees.of(log), log)
})

const finalCheck = (finalState: VaultState, events = log) =>
  verifyHistory(CONFIG, events, { mode: 'final-state', finalState })

describe('final-state check', () => {
  it('passes on good data with the same trees as the full check', async () => {
    const { trees } = await finalCheck(vault)
    expect(vaultStateOf(trees, log)).toEqual(vaultStateOf(validateHistory(CONFIG, log), log))
  })

  it('fails on a tampered root, size or running hash', async () => {
    const bad: VaultState[] = [
      { ...vault, state: { ...vault.state, root: vault.state.root + 1n } },
      { ...vault, keystore: { ...vault.keystore, root: 1n } },
      { ...vault, asp: { ...vault.asp, size: vault.asp.size - 1 } },
      { ...vault, state: { ...vault.state, size: vault.state.size + 1 } },
      { ...vault, nullifiers: { ...vault.nullifiers, running: 'ff'.repeat(32) } },
      { ...vault, deliveries: { ...vault.deliveries, running: '00'.repeat(32) } },
      { ...vault, nullifiers: { ...vault.nullifiers, count: vault.nullifiers.count + 1 } },
    ]
    for (const state of bad) expect(await rejection(() => finalCheck(state))).toBe('final state')
  })

  it('is the default, needs the vault state, and leaves the full check as an option', async () => {
    expect(await rejection(() => verifyHistory(CONFIG, log))).toBe('final state')
    expect((await verifyHistory(CONFIG, log, { finalState: vault })).resumedFrom).toBe(0)
    const i = log.findIndex((e) => e.kind === 'transact_1x1')
    const wrongRoot = structuredClone(log)
    const e = wrongRoot[i] as WalletEvent & { publicSignals: string[] }
    e.publicSignals = e.publicSignals.map((x, j) => (j === 2 ? '1' : x))
    const full = () => verifyHistory(CONFIG, wrongRoot, { mode: 'full' })
    expect(await rejection(full)).toBe('public signals')
  })

  it('still checks every field of each proof but the roots', async () => {
    const i = log.findIndex((e) => e.kind === 'transact_1x1')
    for (const j of [0, 1, 5, 6, 7]) {
      const copy = structuredClone(log)
      const e = copy[i] as WalletEvent & { publicSignals: string[] }
      e.publicSignals = e.publicSignals.map((x, k) => (k === j ? '1' : x))
      expect(await rejection(() => finalCheck(vault, copy))).toBe('public signals')
    }
  })
})

describe('events read from a vault', () => {
  /** What a vault publishes: no proof signals and no context. */
  const published = () =>
    log.map((e) => {
      const copy: Record<string, unknown> = { ...e }
      delete copy.publicSignals
      delete copy.context
      return copy as unknown as WalletEvent
    })

  it('passes the final-state check, and only that one', async () => {
    const { trees } = await finalCheck(vault, published())
    expect(vaultStateOf(trees, log)).toEqual(vault)
    expect(await rejection(() => validateHistory(CONFIG, published()))).toBe('public signals')
  })

  it('still catches a changed envelope, commitment or nullifier', async () => {
    const i = log.findIndex((e) => e.kind === 'transact_1x1')
    const spend = published()[i] as TransactEvent
    const [envelope] = spend.envelopes
    const other = envelope.endsWith('00') ? '11' : '00'
    for (const change of [
      { envelopes: [envelope.slice(0, -2) + other] },
      { outputs: [{ ...spend.outputs[0], cm: 5n }] },
      { nullifier: 5n },
    ]) {
      const copy = published()
      copy[i] = { ...spend, ...change }
      expect(await rejection(() => finalCheck(vault, copy))).toBe('final state')
    }
  })

  it('does not accept half of the proof data', async () => {
    const i = log.findIndex((e) => e.kind === 'transact_1x1')
    for (const missing of ['publicSignals', 'context']) {
      const copy = structuredClone(log)
      delete (copy[i] as unknown as Record<string, unknown>)[missing]
      expect(await rejection(() => finalCheck(vault, copy))).toBe('public signals')
    }
  })
})

/** A store that stops the run after `limit` saves, like a closed app. */
class Interrupting implements ProgressStore {
  saves = 0
  constructor(
    readonly inner: ProgressStore,
    readonly limit: number
  ) {}
  load = () => this.inner.load()
  async save(p: RestoreProgress) {
    await this.inner.save(p)
    if (++this.saves >= this.limit) throw new Error('interrupted')
  }
}

describe('restore progress', () => {
  for (const mode of ['full', 'final-state'] as const) {
    it(`resumes after an interruption with the same result (${mode})`, async () => {
      const store = new MemoryProgressStore()
      const options = { mode, finalState: vault, every: 5 }
      const stopped = new Interrupting(store, 2)
      await expect(verifyHistory(CONFIG, log, { ...options, progress: stopped })).rejects.toThrow(
        'interrupted'
      )
      expect((await store.load())?.index).toBe(9)
      const resumed = await verifyHistory(CONFIG, log, { ...options, progress: store })
      expect(resumed.resumedFrom).toBe(10)
      const fresh = await verifyHistory(CONFIG, log, options)
      expect(fresh.resumedFrom).toBe(0)
      expect(vaultStateOf(resumed.trees, log)).toEqual(vaultStateOf(fresh.trees, log))
      expect((await store.load())?.index).toBe(log.length - 1)
      const again = await verifyHistory(CONFIG, log, { ...options, progress: store })
      expect(again.resumedFrom).toBe(log.length)
    })
  }

  it('starts over when the prefix, the mode or the saved state differs', async () => {
    const store = new MemoryProgressStore()
    const full = { mode: 'full' as const }
    await expect(
      verifyHistory(CONFIG, log, { ...full, progress: new Interrupting(store, 1), every: 8 })
    ).rejects.toThrow('interrupted')
    const saved = await store.load()
    if (saved === null) throw new Error('no progress was saved before the interruption')
    expect(saved.index).toBeGreaterThan(0)
    // Control: the unchanged log resumes from the saved state, so the zeros below mean something
    expect((await verifyHistory(CONFIG, log, { ...full, progress: store })).resumedFrom).toBe(
      saved.index + 1
    )
    const changed = structuredClone(log)
    changed[3] = { ...changed[3], blockHash: 'ab'.repeat(32) }
    const runs = [
      () => verifyHistory(CONFIG, changed, { ...full, progress: store }),
      () => verifyHistory(CONFIG, log, { progress: store, mode: 'final-state', finalState: vault }),
    ]
    for (const run of runs) {
      await store.save(saved)
      expect((await run()).resumedFrom).toBe(0)
    }
    for (const bad of [{ state: 'ff'.repeat(32) }, { index: log.length }, { index: -1 }]) {
      await store.save({ ...saved, ...bad })
      expect((await verifyHistory(CONFIG, log, { ...full, progress: store })).resumedFrom).toBe(0)
    }
  })

  it('does not skip checks on a changed prefix', async () => {
    const store = new MemoryProgressStore()
    await verifyHistory(CONFIG, log, { finalState: vault, progress: store, every: 4 })
    const changed = structuredClone(log)
    changed[1] = { ...changed[1], final: false }
    const run = () => verifyHistory(CONFIG, changed, { finalState: vault, progress: store })
    expect(await rejection(run)).toBe('noncanonical event')
  })
})

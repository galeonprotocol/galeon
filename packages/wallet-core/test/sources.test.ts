// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type Snapshot,
  type WalletEvent,
  MemoryEventSource,
  Trees,
  reconcile,
  restore,
  snapshot,
  vaultStateOf,
} from '../src/index.js'
import { CONFIG, FUNDING, PHRASE, type Scenario, scenario } from './fixture.js'

let s: Scenario
let log: WalletEvent[]
let checkpoint: Snapshot

beforeAll(async () => {
  s = await scenario()
  log = s.chain.log
  checkpoint = snapshot(log)
})

const run = (mirror: readonly WalletEvent[]) =>
  restore({
    phrase: PHRASE,
    config: CONFIG,
    primary: new MemoryEventSource(log),
    secondary: new MemoryEventSource(mirror),
    from: 1,
    to: 10_000,
    checkpoint,
    finalState: vaultStateOf(Trees.of(log), log),
    accounts: FUNDING,
  })

function edit(i: number, change: object): WalletEvent[] {
  const copy = structuredClone(log)
  copy[i] = { ...copy[i], ...change } as WalletEvent
  return copy
}

const firstOf = (kind: WalletEvent['kind']) => log.findIndex((e) => e.kind === kind)

describe('compare all deposit fields across sources', () => {
  it('sets nothing aside when the sources agree', async () => {
    const [wallet] = await run(structuredClone(log))
    expect(wallet.setAside).toEqual([])
    expect(wallet.found.every((f) => f.provenance.verified)).toBe(true)
  })

  const deposit = {
    funder: 1n,
    token: 7n,
    value: 1n,
    context: 5n,
    outputs: [],
    publicSignals: [],
    height: 9_999,
    time: 0n,
    blockHash: 'ab'.repeat(32),
    tx: 'cd'.repeat(32),
    final: false,
    extra: 1n,
  }
  const receipt = {
    from: 1n,
    to: 1n,
    token: 7n,
    amount: 1n,
    height: 9_999,
    tx: 'cd'.repeat(32),
    index: 3,
    blockHash: 'ab'.repeat(32),
    time: undefined,
  }
  const cases = [
    ...Object.entries(deposit).map(([k, v]) => ['deposit', k, v] as const),
    ...Object.entries(receipt).map(([k, v]) => ['receipt', k, v] as const),
  ]

  for (const [kind, key, value] of cases) {
    it(`sets the deposit aside when the sources differ on ${kind} ${key}`, async () => {
      const [wallet] = await run(edit(firstOf(kind), { [key]: value }))
      const dep = log[firstOf('deposit')]
      expect(wallet.setAside).toEqual([
        {
          at: { height: dep.height, tx: dep.tx, index: dep.index, slot: 0 },
          reason: 'sources disagree',
          mine: true,
        },
      ])
      expect(wallet.notes).toEqual(s.original.slice(1))
      const reasons = wallet.found.map((f) => (f.provenance.verified ? 'ok' : f.provenance.reason))
      expect(reasons).toEqual(['ok', 'parent', 'parent'])
      expect(wallet.summary.balance).toBe(1_400_000n)
    })
  }

  it('sets aside only the deposit whose fields differ', async () => {
    const second = log.map((e, i) => [e, i] as const).filter(([e]) => e.kind === 'deposit')[1][1]
    const [wallet] = await run(edit(second, { funder: 1n }))
    expect(wallet.setAside.map((x) => x.at.tx)).toEqual([log[second].tx])
    expect(wallet.notes).toEqual([s.original[0], ...s.original.slice(2)])
    expect(wallet.summary.balance).toBe(400_000n)
  })
})

describe('compare registered keys across sources', () => {
  const both = (primary: readonly WalletEvent[], mirror: readonly WalletEvent[]) =>
    reconcile(CONFIG, primary, mirror, checkpoint, { finalState: vaultStateOf(Trees.of(log), log) })
  const other = 'ab'.repeat(32)

  it('disputes nothing when they agree', async () => {
    expect((await both(log, structuredClone(log))).disputed.size).toBe(0)
  })

  it('disputes a viewing key only one source reports, whichever it is', async () => {
    // Someone else's key, reported differently by the two sources.
    const { owner } = s.others[0]
    const i = log.findIndex((e) => e.kind === 'key' && e.owner === owner)
    const name = `${log[i].tx}:${log[i].index}`
    const bent = edit(i, { pub: other })
    expect([...(await both(log, bent)).disputed]).toEqual([name])
    expect([...(await both(bent, log)).disputed]).toEqual([name])
    expect([...(await both(log, edit(i, { owner: 5n }))).disputed]).toEqual([name])
  })
})

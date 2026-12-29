// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type EventSource,
  type Snapshot,
  type TransactEvent,
  type WalletEvent,
  MemoryEventSource,
  Trees,
  commitment,
  nullifier,
  restore,
  scan,
  snapshot,
  spends,
  summarize,
  vaultStateOf,
} from '../src/index.js'
import { CONFIG, FUNDING, PHRASE, type Scenario, UNIT, scenario } from './fixture.js'
import { rejection } from './helpers.js'

let s: Scenario
let log: WalletEvent[]
let checkpoint: Snapshot

beforeAll(async () => {
  s = await scenario()
  log = s.chain.log
  checkpoint = snapshot(log)
})

const source = (events: readonly WalletEvent[]): EventSource => new MemoryEventSource(events)
const run = (secondary: readonly WalletEvent[], cp: Snapshot = checkpoint, primary = log) =>
  restore({
    phrase: PHRASE,
    config: CONFIG,
    primary: source(primary),
    secondary: source(secondary),
    from: 1,
    to: 10_000,
    checkpoint: cp,
    finalState: vaultStateOf(Trees.of(primary), primary),
    accounts: FUNDING,
  })

/** Copy of the log with event `i` replaced by `change(event)`. */
function edit(i: number, change: (e: WalletEvent) => object): WalletEvent[] {
  const copy = structuredClone(log)
  copy[i] = { ...copy[i], ...change(copy[i]) } as WalletEvent
  return copy
}
const indexOf = (kind: WalletEvent['kind'], nth = 0) =>
  log.map((e, i) => [e, i] as const).filter(([e]) => e.kind === kind)[nth][1]

describe('restore', () => {
  it('restores notes, balance, spent set, change and rotation from a blank start', async () => {
    const [wallet, ...rest] = await run(structuredClone(log))
    expect(rest).toHaveLength(0)
    const { summary, notes, keys } = wallet
    expect(keys.rotation).toBe(1)
    expect(summary.rotation).toBe(1)
    expect(notes).toEqual(s.original)
    expect(summary.balance).toBe(1_400_000n)
    const [a, b, c, d] = summary.rows
    expect([a.spent, b.spent, c.spent, d.spent]).toEqual([true, false, true, false])
    expect(c.note.parent).toBe(a.commitment)
    expect(d.note.parent).toBe(c.commitment)
    expect([c.note.value, d.note.value]).toEqual([600_000n, 400_000n])
    expect(c.note.source).toEqual(a.note.source)
    expect(a.note.source).not.toEqual(b.note.source)
    expect([...summary.spent]).toEqual(
      spends(log)
        .slice(0, 2)
        .map((e) => e.nullifier)
    )
    const before = summarize(
      s.rotated,
      log,
      (await scan(s.rotated, log, { accounts: FUNDING })).found
    )
    expect(summary.noteDigest).toBe(before.noteDigest)
    expect(checkpoint.count).toBe(spends(log).length)
  })

  it('rejects a second source that disagrees on an envelope', async () => {
    const i = indexOf('deposit')
    const mirror = edit(i, (e) => {
      const wire = Buffer.from((e as unknown as { envelopes: string[] }).envelopes[0], 'hex')
      wire[90] ^= 1
      return { envelopes: [wire.toString('hex')] }
    })
    expect(await rejection(() => run(mirror))).toBe('envelope mismatch')
    const asp = edit(i, () => ({ aspEnvelope: '01' + '00'.repeat(312) }))
    expect(await rejection(() => run(asp))).toBe('envelope mismatch')
  })

  it('rejects a missing range', async () => {
    expect(await rejection(() => run(log.slice(1)))).toBe('incomplete range')
    expect(await rejection(() => run(log.slice(0, -1)))).toBe('incomplete range')
    expect(await rejection(() => run([], checkpoint, []))).toBe('incomplete range')
  })

  it('rejects a log that does not end at the checkpoint', async () => {
    const bad = { ...checkpoint, running: 'ff'.repeat(32) }
    expect(await rejection(() => run(log, bad))).toBe('snapshot mismatch')
    const roots = { ...checkpoint, roots: [[1, 1n], ...checkpoint.roots.slice(1)] as const }
    expect(await rejection(() => run(log, roots))).toBe('snapshot mismatch')
    const short = log.slice(0, -1)
    expect(await rejection(() => run(short, checkpoint, short))).toBe('snapshot mismatch')
  })

  it('rejects a history that does not replay, even when both sources agree', async () => {
    const i = indexOf('transact_1x1')
    const bad = edit(i, () => ({ final: false }))
    expect(await rejection(() => run(bad, snapshot(bad), bad))).toBe('noncanonical event')
  })
})

describe('scan', () => {
  it('decrypts payroll outputs, treasury change, forwarded and zero change', async () => {
    const [ngo, a, b, c, d, forward] = s.others
    for (const [i, person] of [a, b, c, d, ngo].entries()) {
      expect((await scan(person, log)).notes).toContainEqual(s.grants[i])
    }
    const { notes: received } = await scan(b, log)
    expect(received.map((n) => n.value)).toEqual([UNIT, 0n])
    const [sent] = (await scan(forward, log)).notes
    expect(sent).toEqual(s.sent)
    expect(sent.parent).toBe(0n)
    const summary = summarize(a, log, (await scan(a, log)).found)
    expect(summary.balance).toBe(0n)
  })

  it('computes nullifiers only the owner can link', async () => {
    const [first] = s.original
    const nf = nullifier(s.rotated.nk, commitment(first))
    expect(spends(log)[0].nullifier).toBe(nf)
    expect(nullifier(s.others[0].nk, commitment(first))).not.toBe(nf)
  })

  it('counts a note paid out to five people as spent', async () => {
    const [ngo] = s.others
    const { rows, spent } = summarize(ngo, log, (await scan(ngo, log)).found)
    const payroll = log.find((e) => e.kind === 'transact_1x5') as TransactEvent
    expect(spends(log)).toContain(payroll)
    expect(spent).toContain(payroll.nullifier)
    expect(rows.map((r) => [r.note.value, r.spent])).toEqual([
      [5n * UNIT, true],
      [UNIT, false],
    ])
  })

  it('keeps a note whose deposit is missing, as unverified', async () => {
    const without = log.filter((_, i) => i !== indexOf('deposit'))
    const { found, setAside } = await scan(s.rotated, without, { accounts: FUNDING })
    expect(setAside).toEqual([])
    const reasons = found.map((f) => (f.provenance.verified ? 'ok' : f.provenance.reason))
    expect(reasons).toEqual(['ok', 'origin', 'origin'])
  })

  it('keeps a note whose source receipt is missing or does not match, as unverified', async () => {
    const i = indexOf('receipt')
    const reasons = async (events: WalletEvent[]) =>
      (await scan(s.rotated, events, { accounts: FUNDING })).found.map((f) =>
        f.provenance.verified ? 'ok' : f.provenance.reason
      )
    const without = log.filter((_, j) => j !== i)
    expect(await reasons(without)).toEqual(['source', 'ok', 'source', 'source'])
    for (const change of [{ amount: UNIT + 1n }, { to: 1n }, { token: 1n }, { height: 10_000 }]) {
      const got = await reasons(edit(i, () => change))
      expect(got).toEqual(['receipt mismatch', 'ok', 'receipt mismatch', 'receipt mismatch'])
    }
  })

  it('treats deposits from accounts it was not told about as received', async () => {
    const { found } = await scan(s.rotated, log)
    expect(found.map((f) => f.received)).toEqual([true, true, true, true])
    const reasons = found.map((f) => (f.provenance.verified ? 'ok' : f.provenance.reason))
    expect(reasons).toEqual(['source', 'source', 'source', 'source'])
    const [wallet] = await run(log)
    expect(wallet.found.every((f) => !f.received && f.provenance.verified)).toBe(true)
    expect(wallet.summary.balance).toBe(summarize(s.rotated, log, found).balance)
  })

  it('marks change verified only when its input was', async () => {
    const { found } = await scan(s.rotated, log, { accounts: FUNDING })
    expect(found.every((f) => f.provenance.verified && !f.received)).toBe(true)
  })
})

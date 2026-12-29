// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import { type WalletEvent, snapshot, validateHistory } from '../src/index.js'
import { CONFIG, scenario } from './fixture.js'
import { rejection } from './helpers.js'

let log: WalletEvent[]

beforeAll(async () => {
  log = (await scenario()).chain.log
})

function edit(kind: WalletEvent['kind'], change: (e: WalletEvent) => object, nth = 0) {
  const copy = structuredClone(log)
  const i = copy.map((e, j) => [e, j] as const).filter(([e]) => e.kind === kind)[nth][1]
  copy[i] = { ...copy[i], ...change(copy[i]) } as WalletEvent
  return copy
}
const reason = (copy: WalletEvent[]) => rejection(() => validateHistory(CONFIG, copy))
const field = <K extends string>(e: WalletEvent, k: K) => (e as unknown as Record<K, unknown>)[k]

describe('history', () => {
  it('replays the simulated history', () => {
    expect(() => validateHistory(CONFIG, log)).not.toThrow()
    expect(snapshot(log).roots).toHaveLength(3)
  })

  it('rejects unfinalized, foreign or out-of-order events', async () => {
    expect(await reason(edit('transact_1x1', () => ({ final: false })))).toBe('noncanonical event')
    for (const k of ['chain', 'vault', 'version'] as const) {
      const copy = edit('deposit', (e) => ({ [k]: e[k] + 1n }))
      expect(await reason(copy)).toBe('noncanonical event')
    }
    expect(await reason(edit('receipt', () => ({ height: 0 })))).toBe('noncanonical event')
    expect(await reason(edit('key', () => ({ tx: 'xyz' })))).toBe('noncanonical event')
    const swapped = structuredClone(log)
    ;[swapped[0], swapped[1]] = [swapped[1], swapped[0]]
    expect(await reason(swapped)).toBe('noncanonical event')
  })

  it('takes two events of one block only in their order', async () => {
    const [first, second] = log
    const place = (index: number) => ({ ...second, height: first.height, tx: first.tx, index })
    const rest = log.slice(2)
    const at = (index: number) => [{ ...first, index: 4 }, place(index), ...rest] as WalletEvent[]
    expect(() => validateHistory(CONFIG, at(5))).not.toThrow()
    expect(await reason(at(3))).toBe('noncanonical event')
    expect(await reason(at(4))).toBe('noncanonical event')
  })

  it('holds a deposit to the value and commitment of its proof', async () => {
    const value = edit('deposit', (e) => ({ value: (field(e, 'value') as bigint) + 1n }))
    expect(await reason(value)).toBe('public signals')
    const other = edit('deposit', (e) => ({
      outputs: (field(e, 'outputs') as object[]).map((o) => ({ ...o, cm: 5n })),
    }))
    // Nothing after it, because the roots of later proofs would show it too.
    const end = other.findIndex((e) => e.kind === 'deposit') + 1
    expect(await reason(other.slice(0, end))).toBe('public signals')
  })

  it('rejects a duplicate transaction', async () => {
    const copy = edit('receipt', () => ({ tx: log[0].tx, index: log[0].index }))
    expect(await reason(copy)).toBe('duplicate transaction')
  })

  it('rejects public signals that do not match the replayed trees', async () => {
    const wrongRoot = edit('transact_1x1', (e) => {
      const signals = [...(field(e, 'publicSignals') as string[])]
      signals[3] = '1'
      return { publicSignals: signals }
    })
    expect(await reason(wrongRoot)).toBe('public signals')
    const context = edit('deposit', (e) => ({ context: (field(e, 'context') as bigint) + 1n }))
    expect(await reason(context)).toBe('public signals')
    const amount = edit('transact_1x1', (e) => ({
      amountOut: (field(e, 'amountOut') as bigint) + 1n,
    }))
    expect(await reason(amount)).toBe('public signals')
    const admit = edit('admit', () => ({ leaf: 1n }))
    expect(await reason(admit)).toBe('public signals')
  })

  it('rejects a missing envelope or output', async () => {
    const wires = edit('transact_1x5', (e) => ({
      envelopes: (field(e, 'envelopes') as string[]).slice(1),
    }))
    expect(await reason(wires)).toBe('output count')
    const outputs = edit('deposit', () => ({ outputs: [] }))
    expect(await reason(outputs)).toBe('output count')
  })

  it('does not read envelope contents', () => {
    const wrong = edit('transact_1x1', (e) => ({
      envelopes: (field(e, 'envelopes') as string[]).map((w) => '02' + w.slice(2)),
    }))
    expect(() => validateHistory(CONFIG, wrong)).not.toThrow()
    expect(() =>
      validateHistory(
        CONFIG,
        edit('deposit', () => ({ aspEnvelope: '01' }))
      )
    ).not.toThrow()
  })

  it('rejects a deposit with a false value or another token', async () => {
    expect(await reason(edit('deposit', () => ({ value: -1n })))).toBe('deposit intent')
    expect(await reason(edit('deposit', () => ({ value: 0n })))).toBe('public signals')
    expect(await reason(edit('deposit', () => ({ token: 1n })))).toBe('deposit intent')
    expect(await reason(edit('deposit', () => ({ funder: 1n << 160n })))).toBe('deposit intent')
    expect(await reason(edit('deposit', () => ({ funder: -1n })))).toBe('deposit intent')
  })

  it('rejects a reused nullifier', async () => {
    const first = log.find((e) => e.kind === 'transact_1x1') as WalletEvent
    const copy = edit(
      'transact_1x1',
      (e) => ({
        nullifier: field(first, 'nullifier'),
        publicSignals: [
          String(field(first, 'nullifier')),
          ...(field(e, 'publicSignals') as string[]).slice(1),
        ],
      }),
      1
    )
    expect(await reason(copy)).toBe('duplicate attribution')
  })

  it('rejects outputs out of order or with another time', async () => {
    const order = edit('transact_1x1', (e) => ({
      outputs: (field(e, 'outputs') as { leaf: number }[]).map((o) => ({ ...o, leaf: o.leaf + 1 })),
    }))
    expect(await reason(order)).toBe('leaf order')
    const time = edit('deposit', (e) => ({
      outputs: (field(e, 'outputs') as { time: bigint }[]).map((o) => ({
        ...o,
        time: o.time + 1n,
      })),
    }))
    expect(await reason(time)).toBe('leaf order')
  })

  it('rejects an unknown event kind', async () => {
    expect(await reason(edit('admit', () => ({ kind: 'mint' })))).toBe('event kind')
  })
})

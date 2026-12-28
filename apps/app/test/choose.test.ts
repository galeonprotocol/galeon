// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { choose } from '../src/wallet/choose.js'
import { refusal } from './setup.js'

/** One note per value, named by its place. Those after `|` wait for approval. */
const notes = (ready: bigint[], waiting: bigint[] = [], small: bigint[] = []) =>
  [...ready, ...waiting].map((value, i) => ({
    note: { value },
    nullifier: BigInt(i),
    approved: i < ready.length,
    small: small.includes(value),
  }))
const reason = (...args: Parameters<typeof choose>) => refusal((async () => choose(...args))())

describe('choose', () => {
  it('takes the smallest note that covers the amount', () => {
    const held = notes([90n, 40n, 60n])
    expect(choose(held, 50n)).toEqual([{ nullifier: 2n, amount: 50n }])
    expect(choose(held, 40n)).toEqual([{ nullifier: 1n, amount: 40n }])
  })

  it('adds up notes, largest first, when none covers it', () => {
    const held = notes([90n, 40n, 60n])
    expect(choose(held, 160n)).toEqual([
      { nullifier: 0n, amount: 90n },
      { nullifier: 2n, amount: 60n },
      { nullifier: 1n, amount: 10n },
    ])
    expect(choose(held, 150n)).toHaveLength(2)
  })

  it('takes everything approved', () => {
    expect(choose(notes([5n, 5n], [7n]), 'all')).toEqual([
      { nullifier: 0n, amount: 5n },
      { nullifier: 1n, amount: 5n },
    ])
  })

  it('leaves small payments out of everything unless asked', async () => {
    const held = notes([50n, 1n, 2n], [], [1n])
    expect(choose(held, 'all').map((p) => p.amount)).toEqual([50n, 2n])
    expect(choose(held, 'all and small').map((p) => p.amount)).toEqual([50n, 2n, 1n])
    expect(await reason(notes([1n], [7n], [1n]), 'all')).toBe('only small payments')
  })

  it('says why it cannot', async () => {
    expect(await reason([], 'all')).toBe('balance')
    expect(await reason(notes([], [7n]), 'all')).toBe('waiting for approval')
    expect(await reason(notes([5n], [7n]), 6n)).toBe('waiting for approval')
    expect(await reason(notes([5n], [7n]), 13n)).toBe('balance')
    expect(await reason(notes([5n]), 0n)).toBe('amount')
  })
})

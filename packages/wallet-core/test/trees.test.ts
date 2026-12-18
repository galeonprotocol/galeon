// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import { type WalletEvent, Trees, rootOf, treesOf } from '../src/index.js'
import { scenario } from './fixture.js'

let log: WalletEvent[]

beforeAll(async () => {
  log = (await scenario()).chain.log
})

/** Trees built the old way: one event at a time. */
function stepwise(events: readonly WalletEvent[]): Trees {
  const t = new Trees()
  for (const e of events) t.apply(e)
  return t
}

const state = (t: Trees) =>
  [t.keystore, t.asp, t.state].map((x) => [x.size, rootOf(x), x.leaves.join()])

describe('trees', () => {
  it('give the same leaves and roots built in a batch as one event at a time', () => {
    for (let n = 1; n <= log.length; n++) {
      expect(state(Trees.of(log.slice(0, n)))).toEqual(state(stepwise(log.slice(0, n))))
    }
  })

  it('give the same trees extended in parts, rotations included', () => {
    const want = state(stepwise(log))
    for (let cut = 0; cut <= log.length; cut++) {
      const t = Trees.of(log.slice(0, cut)).extend(log.slice(cut))
      expect(state(t)).toEqual(want)
    }
  })

  it('are cached per log and extended only when history is appended', () => {
    const copy = log.slice(0, 10)
    const first = treesOf(copy)
    expect(treesOf(copy)).toBe(first)
    copy.push(...log.slice(10))
    const grown = treesOf(copy)
    expect(grown).toBe(first)
    expect(state(grown)).toEqual(state(stepwise(log)))
    copy[copy.length - 1] = structuredClone(copy[copy.length - 1])
    const replaced = treesOf(copy)
    expect(replaced).not.toBe(first)
    expect(state(replaced)).toEqual(state(stepwise(log)))
    copy.pop()
    expect(state(treesOf(copy))).toEqual(state(stepwise(log.slice(0, -1))))
  })
})

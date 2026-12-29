// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { type BoundName, type KeyEvent, BOUNDS, bound, deriveKeys, recover } from '../src/index.js'
import { CONFIG, Chain, PHRASE } from './fixture.js'
import { rejection } from './helpers.js'

async function keyHistory(): Promise<KeyEvent[]> {
  const chain = new Chain()
  chain.register(await deriveKeys(PHRASE, CONFIG))
  for (let rotation = 0; rotation <= BOUNDS.rotation; rotation++) {
    chain.register(await deriveKeys(PHRASE, CONFIG, { index: BOUNDS.owner, rotation }))
  }
  return chain.log as KeyEvent[]
}

// Every rotation stretches the phrase again, which is slow on purpose.
describe('limits', { timeout: 30_000 }, () => {
  it('keeps the script limits', () => {
    expect(BOUNDS).toEqual({ owner: 3, program: 15, rotation: 15 })
  })

  for (const name of Object.keys(BOUNDS) as BoundName[]) {
    it(`accepts the last ${name} and rejects the next`, async () => {
      expect(bound(name, BOUNDS[name])).toBe(BOUNDS[name])
      expect(await rejection(() => bound(name, BOUNDS[name] + 1))).toBe('search limit reached')
      expect(await rejection(() => bound(name, -1))).toBe('search limit reached')
      expect(await rejection(() => bound(name, 0.5))).toBe('search limit reached')
    })
  }

  it('refuses to derive past the owner and rotation limits', async () => {
    const over = [{ index: BOUNDS.owner + 1 }, { rotation: BOUNDS.rotation + 1 }]
    for (const o of over) {
      expect(await rejection(() => deriveKeys(PHRASE, CONFIG, o))).toBe('search limit reached')
    }
    const w = await deriveKeys(PHRASE, CONFIG)
    expect(await rejection(() => w.grantSecret(BOUNDS.program + 1, 0n, 0n, 0n))).toBe(
      'search limit reached'
    )
  })

  it('recovers the last owner and rotation and rederives the last program', async () => {
    const history = await keyHistory()
    const [initial, last] = await recover(PHRASE, CONFIG, history)
    expect(initial.index).toBe(0)
    expect(last.index).toBe(BOUNDS.owner)
    expect(last.rotation).toBe(BOUNDS.rotation)
    expect(last.owner).not.toBe(initial.owner)
    const w = await deriveKeys(PHRASE, CONFIG, { rotation: 7 })
    expect(w.grantSecret(15, 1n, 1n, 0n)).toBe(initial.grantSecret(15, 1n, 1n, 0n))
  })

  it('rejects a rotation past the limit', async () => {
    const history = await keyHistory()
    const past = { ...history[history.length - 1], auth: 5n }
    const overrun = [...history, past]
    expect(await rejection(() => recover(PHRASE, CONFIG, overrun))).toBe('search limit reached')
  })

  it('recovers keys that were registered more than once', async () => {
    const [first] = await keyHistory()
    const twice = await recover(PHRASE, CONFIG, [first, first])
    expect(twice.map((k) => [k.index, k.rotation])).toEqual([[0, 0]])
    const next = await deriveKeys(PHRASE, CONFIG, { rotation: 1 })
    const rotated = { ...first, ...next.registration }
    for (const [log, rotation] of [
      [[first, first, rotated], 1],
      [[first, rotated, rotated], 1],
      [[first, rotated, first], 0],
      [Array(BOUNDS.rotation + 5).fill(first), 0],
    ] as const) {
      expect((await recover(PHRASE, CONFIG, log))[0].rotation).toBe(rotation)
    }
  })

  it('rejects a registration that does not match the derived keys', async () => {
    const history = await keyHistory()
    for (const field of ['auth', 'nkh'] as const) {
      const copy = [...history]
      copy[copy.length - 1] = { ...copy[copy.length - 1], [field]: 0n }
      expect(await rejection(() => recover(PHRASE, CONFIG, copy))).toBe('key digest')
    }
    const copy = [...history]
    copy[copy.length - 1] = { ...copy[copy.length - 1], pub: 'ab'.repeat(32) }
    expect(await rejection(() => recover(PHRASE, CONFIG, copy))).toBe('key digest')
  })

  it('rejects a phrase with no registered key', async () => {
    expect(await rejection(() => recover(PHRASE, CONFIG, []))).toBe('search limit reached')
    const other = await recover(PHRASE, { ...CONFIG, version: 2n }, await keyHistory()).catch(
      (e: Error) => e.message
    )
    expect(other).toBe('search limit reached')
  })
})

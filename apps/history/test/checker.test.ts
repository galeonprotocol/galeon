// SPDX-License-Identifier: GPL-3.0-or-later
import {
  PIECE_EVENTS,
  type WalletEvent,
  encodeCompact,
  encodeEvents,
  pieceName,
  tailName,
} from '@galeon/wallet-core'
import { beforeAll, expect, it } from 'vitest'
import { type Files, cut } from '../../../packages/wallet-core/test/history-files.js'
import { Checker } from '../src/checker.js'
import { refOf } from '../src/published.js'
import { IDENTITY, TestChain, generated } from './chain.js'

let chain: TestChain
let files: Files
beforeAll(async () => {
  chain = new TestChain().grow(await generated(40, 2 * PIECE_EVENTS + 30))
  files = cut(chain.events)
})
const checker = (asked: string[] = []) =>
  new Checker(async (name) => {
    asked.push(name)
    return files.files.get(name)!
  })
const stateOf = (events: readonly WalletEvent[]) => chain.stateAt(events.at(-1)!.blockHash)

it('reads only what is new, and everything when something is gone', async () => {
  const asked: string[] = []
  const checks = checker(asked)
  const { events } = chain
  // Whole blocks: the first events and a few more, past a piece, back, and to another end.
  const ends = [600, 700, 1_040, 700, 1_054].map((n) => {
    const { height } = events[n - 1]
    return events.filter((e) => e.height <= height)
  })
  const sizes: number[] = []
  for (const part of ends) {
    const made = cut(part)
    for (const [name, bytes] of made.files) files.files.set(name, bytes)
    asked.length = 0
    await checks.check(IDENTITY, { ...made.head, startBlock: 1 }, stateOf(part))
    sizes.push(asked.length)
  }
  // A piece of each stream and the tail; only the tail; what follows; all again; what follows.
  expect(sizes).toEqual([3, 1, 3, 3, 3])
})

it('notices a file that isn’t what was written, and then reads everything again', async () => {
  const { head } = files
  const state = stateOf(chain.events)
  const checks = checker()
  await checks.check(IDENTITY, head, state)
  const name = tailName(head.tail!)
  const bytes = files.files.get(name)!
  files.files.set(name, bytes.slice().fill(0, 40, 41))
  await expect(checks.check(IDENTITY, head, state)).rejects.toThrow('history hash')
  files.files.set(name, bytes)
  await checks.check(IDENTITY, head, state)
  const other = { ...state, nullifiers: { ...state.nullifiers, count: 1 } }
  await expect(checks.check(IDENTITY, head, other)).rejects.toThrow('final state')
})

it('compares the compact piece with the events', async () => {
  const { head } = files
  const events = chain.events.slice(0, PIECE_EVENTS)
  const short = encodeCompact({ first: 0, leaf: 0, events })
  short[20] ^= 1
  const wrong = refOf(short, head.compact[0].count)
  files.files.set(pieceName(wrong), short)
  const changed = { ...head, compact: [wrong, head.compact[1]] }
  const check = checker().check(IDENTITY, changed, stateOf(chain.events))
  await expect(check).rejects.toThrow('compact piece')
})

it('refuses a tail that doesn’t go on from the sealed pieces', async () => {
  const { head } = files
  const events = chain.events.filter((e) => e.kind === 'exit').slice(-1)
  const bytes = encodeEvents(IDENTITY, { first: 0, leaf: 0, events })
  const tail = refOf(bytes, 1)
  files.files.set(tailName(tail), bytes)
  const check = checker().check(IDENTITY, { ...head, tail }, stateOf(chain.events))
  await expect(check).rejects.toThrow('history order')
})

// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type CompactOutput,
  type FetchPiece,
  type HistoryHead,
  type OperationEvent,
  type WalletEvent,
  ENVELOPE_KEM,
  EventOrder,
  HistoryState,
  PIECE_EVENTS,
  Trees,
  decodeCompact,
  decodeEvents,
  deriveKeys,
  encodeCompact,
  encodeEvents,
  formatHistoryHead,
  isOperation,
  operations,
  parseHistoryHead,
  pieceName,
  readCompact,
  readHistory,
  scan,
  tailName,
  vaultStateOf,
} from '../src/index.js'
import { concatBytes, fromHex, uint } from '../src/bytes.js'
import { viewingSecret } from '../src/opener.js'
import { hintOf } from './compact-hint.js'
import { CONFIG, PHRASE, scenario } from './fixture.js'
import { generateHistory } from './generate.js'
import { rejection } from './helpers.js'
import { type Files, IDENTITY, all, asRead, cut, from, padded, refOf } from './history-files.js'

let log: WalletEvent[]
let made: Files
const stateOf = (events: readonly WalletEvent[]) => vaultStateOf(Trees.of(events), events)
/** What an honest node says at the end of `events`. */
const vaultAt = (events: readonly WalletEvent[]) => {
  const { height: number, blockHash: hash } = events[events.length - 1]
  return { block: { number, hash }, state: stateOf(events) }
}
const refuses = (head: HistoryHead, files = made.files) =>
  rejection(() => all(readHistory(IDENTITY, head, from({ files }))))
const refusesCompact = (head: HistoryHead, files = made.files) =>
  rejection(() => all(readCompact(IDENTITY, head, from({ files }))))

beforeAll(async () => {
  // Five outputs in one event, a rotation and real envelopes, among enough exits for two pieces.
  const [a, b] = await Promise.all([scenario(), generateHistory(30)])
  log = padded(asRead([...a.chain.log, ...b.log]), 2 * PIECE_EVENTS + 100)
  made = cut(log)
}, 60_000)

describe('the full stream', () => {
  it('gives the events that went in, and the state the vault has', async () => {
    const kinds = new Set(log.map((e) => e.kind))
    expect(kinds).toEqual(new Set(['key', 'deposit', 'transact_1x1', 'transact_1x5', 'exit']))
    const read = await all(readHistory(IDENTITY, made.head, from(made), vaultAt(log)))
    expect(read).toEqual(log)
  })

  it('reads a piece at a time, and takes bytes as well as a stream', async () => {
    const asked: string[] = []
    const pieces = readHistory(IDENTITY, made.head, async (name) => {
      asked.push(name)
      return made.files.get(name) as Uint8Array
    })
    const { full, tail } = made.head
    const first = await pieces.next()
    expect(first.value).toHaveLength(PIECE_EVENTS)
    // The tail comes first, because it is the one that goes away.
    expect(asked).toEqual([tailName(tail!), pieceName(full[0])])
    await pieces.return()
  })

  it('works without sealed pieces, without a tail and without events', async () => {
    const few = cut(log.slice(0, 3))
    expect(few.head.full).toEqual([])
    expect(await all(readHistory(IDENTITY, few.head, from(few)))).toEqual(log.slice(0, 3))
    const whole = cut(log.slice(0, PIECE_EVENTS))
    expect(whole.head.tail).toBeNull()
    expect(await all(readHistory(IDENTITY, whole.head, from(whole)))).toHaveLength(PIECE_EVENTS)
    const none = { ...few.head, tail: null }
    expect(
      await all(readHistory(IDENTITY, none, from(few), { block: none.block, state: stateOf([]) }))
    ).toEqual([])
    expect(await all(readCompact(IDENTITY, none, from(few)))).toEqual([])
  })

  it('refuses a history that is whole and isn’t the vault’s', async () => {
    const at = log.findIndex((e) => e.kind === 'exit')
    const state = vaultAt(log)
    const other = cut(log.filter((_, i) => i !== at))
    const read = () => all(readHistory(IDENTITY, other.head, from(other), state))
    expect(await rejection(read)).toBe('final state')
  })

  it('refuses a head whose block isn’t the node’s', async () => {
    const { block } = made.head
    for (const change of [{ number: block.number + 1_000_000 }, { hash: 'ab'.repeat(32) }]) {
      const head = { ...made.head, block: { ...block, ...change } }
      const read = () => all(readHistory(IDENTITY, head, from(made), vaultAt(log)))
      expect(await rejection(read)).toBe('history block')
    }
  })

  it('stops as soon as there is more than the vault has', async () => {
    const vault = { ...vaultAt(log), state: stateOf(log.slice(0, 10)) }
    const asked: string[] = []
    const get: FetchPiece = (name, piece) => {
      asked.push(name)
      return from(made)(name, piece)
    }
    expect(await rejection(() => all(readHistory(IDENTITY, made.head, get, vault)))).toBe(
      'final state'
    )
    expect(asked).toEqual([tailName(made.head.tail!), pieceName(made.head.full[0])])
  })

  it('goes on from where another reading got to', () => {
    const order = new EventOrder(made.head)
    const half = log.slice(0, 300)
    order.take({ first: 0, leaf: 0, events: half })
    const next = { first: 300, leaf: order.leaves, events: log.slice(300) }
    const after = new EventOrder(made.head, order)
    after.take(next)
    expect([after.events, order.events]).toEqual([log.length, 300])
    expect(() => new EventOrder(made.head, order).take({ ...next, events: half })).toThrow(
      'history order'
    )
  })

  it('builds the same state in parts', () => {
    const parts = new HistoryState()
    for (let i = 0; i < log.length; i += 100) parts.add(log.slice(i, i + 100))
    const { asp: _asp, ...whole } = stateOf(log)
    expect(parts.state).toEqual(whole)
    parts.check(stateOf(log))
  })
})

describe('pieces that are wrong', () => {
  const other = (piece: { sha256: string }, name: 'full' | 'compact') =>
    made.head[name].map((p, i) => (i === 0 ? { ...p, ...piece } : p))

  it('refuses altered bytes, wherever they are', async () => {
    const names = [pieceName(made.head.full[1]), tailName(made.head.tail!)]
    for (const name of names) {
      const files = new Map(made.files)
      const bytes = files.get(name)!.slice()
      bytes[bytes.length >> 1] ^= 1
      expect(await refuses(made.head, files.set(name, bytes))).toBe('history hash')
    }
    const name = pieceName(made.head.compact[0])
    const bytes = made.files.get(name)!.slice()
    bytes[100] ^= 1
    const files = new Map(made.files).set(name, bytes)
    expect(await refusesCompact(made.head, files)).toBe('history hash')
  })

  it('refuses a short or long piece, and stops reading a long one', async () => {
    const [piece] = made.head.full
    const bytes = made.files.get(pieceName(piece))!
    const short = new Map(made.files).set(pieceName(piece), bytes.subarray(0, -1))
    expect(await refuses(made.head, short)).toBe('history length')
    let sent = 0
    const endless = async function* () {
      for (;;) {
        sent++
        yield new Uint8Array(100_000)
      }
    }
    const read = readHistory(IDENTITY, { ...made.head, tail: null }, async () => endless())
    expect(await rejection(() => all(read))).toBe('history length')
    expect(sent).toBeLessThan(2 + piece.length / 100_000)
  })

  it('refuses pieces that are missing, repeated or in another order', async () => {
    const { full, compact, tail } = made.head
    const change = async (to: number[]) => {
      const head = {
        ...made.head,
        full: to.map((i) => full[i]),
        compact: to.map((i) => compact[i]),
      }
      return [await refuses(head), await refusesCompact(head)]
    }
    for (const to of [[1, 0], [0, 0], [0, 1, 1], [1], [0]]) {
      expect(await change(to)).toEqual(['history order', 'history order'])
    }
    // Without its tail a history is older and not wrong, so only the vault can tell.
    const cutShort = { ...made.head, tail: null }
    const read = () => all(readHistory(IDENTITY, cutShort, from(made), vaultAt(log)))
    expect(await rejection(read)).toBe('final state')
    expect(tail).not.toBeNull()
    await expect(all(readHistory(IDENTITY, made.head, from({ files: new Map() })))).rejects.toThrow(
      '404'
    )
  })

  it('refuses a count that isn’t the piece’s own', async () => {
    const files = new Map(made.files)
    const bytes = encodeEvents(IDENTITY, { first: 0, leaf: 0, events: log.slice(0, 511) })
    const ref = refOf(bytes, PIECE_EVENTS)
    files.set(pieceName(ref), bytes)
    expect(await refuses({ ...made.head, full: other(ref, 'full') }, files)).toBe('history count')
    const wrong = { ...made.head.compact[0], count: 1 }
    const head = { ...made.head, compact: other(wrong, 'compact') }
    expect(await refusesCompact(head)).toBe('history count')
    const tail = { ...made.head.tail!, count: 1 }
    expect(await refuses({ ...made.head, tail })).toBe('history count')
    expect(await refusesCompact({ ...made.head, tail })).toBe('history count')
  })

  it('refuses one stream in the place of the other, and another format', async () => {
    const bytes = made.files.get(pieceName(made.head.full[0]))!
    const short = made.files.get(pieceName(made.head.compact[0]))!
    expect(await rejection(() => decodeCompact(bytes))).toBe('history piece')
    expect(await rejection(() => decodeEvents(IDENTITY, short))).toBe('history piece')
    for (const at of [0, 4, 5]) {
      const changed = bytes.slice()
      changed[at] ^= 1
      expect(await rejection(() => decodeEvents(IDENTITY, changed))).toBe('history piece')
    }
  })

  it('refuses bytes that are missing or left over, and a kind it doesn’t know', async () => {
    const bytes = encodeEvents(IDENTITY, { first: 0, leaf: 0, events: log.slice(0, 20) })
    for (const size of [0, 3, 17, 18, 19, bytes.length - 1]) {
      const part = bytes.subarray(0, size)
      expect(await rejection(() => decodeEvents(IDENTITY, part))).toBe('history piece')
    }
    const more = concatBytes(bytes, uint(0, 1))
    expect(await rejection(() => decodeEvents(IDENTITY, more))).toBe('history piece')
    const kind = bytes.slice()
    kind[18] = 9
    expect(await rejection(() => decodeEvents(IDENTITY, kind))).toBe('history piece')
  })

  it('refuses a compact piece that isn’t made from the events', async () => {
    const changed = made.files.get(pieceName(made.head.compact[0]))!.slice()
    changed[18 + 47] ^= 1 // an amount
    const ref = refOf(changed, made.head.compact[0].count)
    const files = new Map(made.files).set(pieceName(ref), changed)
    const head = { ...made.head, compact: other(ref, 'compact') }
    // Alone it looks right.
    expect(await all(readCompact(IDENTITY, head, from({ files })))).not.toEqual([])
    expect(await refuses(head, files)).toBe('compact piece')
    for (const change of [{ length: 1 }, { count: 1 }]) {
      const wrong = { ...made.head.compact[0], ...change }
      const lie = { ...made.head, compact: other(wrong, 'compact') }
      expect(await refuses(lie)).toBe('compact piece')
    }
  })

  it('refuses events out of the chain’s order', async () => {
    const order = (events: WalletEvent[], block = made.head.block, startBlock = 1) =>
      rejection(() => new EventOrder({ block, startBlock }).take({ first: 0, leaf: 0, events }))
    const [a, b] = log.slice(0, 2).map((e) => ({ ...e }))
    const same = { height: 1, blockHash: a.blockHash }
    expect(await order([b, a])).toBe('history order')
    expect(await order([a, a])).toBe('history order')
    expect(await order([a, { ...b, height: 1, index: 1 }])).toBe('history order') // two hashes
    expect(await order([a, { ...b, blockHash: a.blockHash }])).toBe('history order') // one hash
    expect(await order([a, b], { number: 1, hash: a.blockHash })).toBe('history order')
    expect(await order([a], { number: 1, hash: b.blockHash })).toBe('history order')
    expect(await order([a], made.head.block, 2)).toBe('history order')
    new EventOrder(made.head).take({ first: 0, leaf: 0, events: [a, { ...b, ...same, index: 1 }] })
  })
})

describe('events the format has no place for', () => {
  it('refuses them instead of leaving something out', async () => {
    const refusesEvent = (change: object, kind: WalletEvent['kind'] = 'deposit') => {
      const e = log.find((x) => x.kind === kind)!
      const leaf = isOperation(e) ? e.outputs[0].leaf : 0
      const events = [{ ...e, ...change } as WalletEvent]
      return rejection(() => encodeEvents(IDENTITY, { first: 0, leaf, events }))
    }
    const deposit = log.find((x) => x.kind === 'deposit') as OperationEvent
    const changes: object[] = [
      { chain: 1n },
      { final: false },
      { kind: 'receipt' },
      { kind: 'admit' },
      { token: 5n },
      { context: 1n },
      { publicSignals: [] },
      { outputs: [] },
      { outputs: [{ ...deposit.outputs[0], leaf: 999 }] },
      { time: 1n },
      { tx: 'AB'.repeat(32) },
      { envelopes: ['abc'] },
      { envelopes: ['00'.repeat(2 ** 16)] },
    ]
    for (const change of changes) expect(await refusesEvent(change)).toBe('history event')
    expect(await refusesEvent({ height: 2 ** 48 })).toBe('integer width')
    expect(await refusesEvent({ time: 1n }, 'exit')).toBe('history event')
    expect(await refusesEvent({ time: 1n }, 'key')).toBe('history event')
  })
})

describe('the head', () => {
  const text = () => formatHistoryHead(IDENTITY, made.head)
  const parse = (x: string, id = IDENTITY, start = 1) => parseHistoryHead(x, id, start)
  const changed = (change: object) => JSON.stringify({ ...JSON.parse(text()), ...change })

  it('comes back as it was', () => {
    expect(parse(text())).toEqual(made.head)
  })

  it('refuses another vault', async () => {
    const changes = [{ chain: 1n }, { vault: 1n }, { token: 1n }, { version: 2n }, { configId: '' }]
    for (const change of changes) {
      expect(await rejection(() => parse(text(), { ...IDENTITY, ...change }))).toBe('history head')
    }
    expect(await rejection(() => parse(text(), IDENTITY, 2))).toBe('history head')
  })

  it('refuses what isn’t a head', async () => {
    const { block, full, compact, tail } = made.head
    const [piece] = full
    const wrong = [
      ...['', 'null', '[]', '{}', ' '.repeat(2 ** 23 + 1)],
      ...[
        { format: 'galeon-history-2' },
        { block: null },
        { block: { ...block, number: 0 } },
        { block: { ...block, number: 1.5 } },
        { block: { ...block, hash: '0x' + block.hash } },
        { full: {} },
        { full: full.slice(1) },
        { full: [null, full[1]] },
        { full: [{ ...piece, count: 511 }, full[1]] },
        { full: [{ ...piece, sha256: '../head' }, full[1]] },
        { full: [{ ...piece, length: 2 ** 22 + 1 }, full[1]] },
        { full: [{ ...piece, length: -1 }, full[1]] },
        { compact: [{ ...compact[0], count: 5 * 512 + 1 }, compact[1]] },
        { compact: Array.from({ length: 20_001 }, () => compact[0]) },
        { tail: undefined },
        { tail: { ...tail, count: 0 } },
      ].map(changed),
    ]
    for (const x of wrong) expect(await rejection(() => parse(x))).toBe('history head')
  })
})

describe('the compact stream', () => {
  it('has the key, the part and the commitment of every output, in 88 bytes', async () => {
    const outputs = await all(readCompact(IDENTITY, made.head, from(made)))
    const wanted = operations(log).flatMap((e) =>
      e.outputs.map(({ cm, leaf }, i) => {
        const wire = fromHex(e.envelopes[i])
        const [enc, part] = [wire.subarray(2, 34), wire.subarray(66 + 32, 66 + 56)]
        return { leaf, commitment: cm, enc, part }
      })
    )
    expect(outputs).toEqual(wanted)
    const [{ length, count }] = made.head.compact
    expect(length).toBe(18 + 88 * count + 4)
  })

  it('lets a wallet find its records and read their amounts, and nobody else’s', async () => {
    const keys = await deriveKeys(PHRASE, CONFIG)
    const secret = await viewingSecret(keys.view)
    const outputs = await all(readCompact(IDENTITY, made.head, from(made)))
    const token = CONFIG.token.toString(16).padStart(40, '0').slice(0, 16)
    const mine = outputs.flatMap((o) => {
      const hint = hintOf(secret, o)
      return hint.token === token ? [[o.commitment, hint.value]] : []
    })
    const { found } = await scan(keys, await all(readHistory(IDENTITY, made.head, from(made))))
    expect(mine.length).toBeGreaterThan(5)
    expect(mine.length).toBeLessThan(outputs.length)
    // The scenario rotates the wallet's viewing key, and the first key opens what came before.
    expect(new Set(mine)).toEqual(new Set(found.map((f) => [f.commitment, f.note.value])))
  })

  it('believes an altered amount, which only the whole envelope gives away', async () => {
    const keys = await deriveKeys(PHRASE, CONFIG)
    const secret = await viewingSecret(keys.view)
    const { found } = await scan(keys, log)
    const outputs = await all(readCompact(IDENTITY, made.head, from(made)))
    const own = outputs.find((o) => o.commitment === found[0].commitment) as CompactOutput
    const part = own.part!.slice()
    part[15] ^= 1
    expect(hintOf(secret, { ...own, part }).value).toBe(found[0].note.value ^ 1n)
  })

  it('names the envelopes of another version, key type or size', () => {
    const e = operations(log).find((x) => x.kind === 'transact_1x5')!
    const [wire] = e.envelopes
    const hybrid = `02${ENVELOPE_KEM.X25519_MLKEM.toString(16).padStart(2, '0')}`
    const envelopes = [wire, '03' + wire.slice(2), hybrid + wire.slice(4), wire + '00', '']
    const piece = { first: 7, leaf: e.outputs[0].leaf, events: [{ ...e, envelopes }] }
    const { first, leaf, outputs } = decodeCompact(encodeCompact(piece))
    expect([first, leaf]).toEqual([7, piece.leaf])
    expect(outputs.map((o) => o.commitment)).toEqual(e.outputs.map((o) => o.cm))
    expect(outputs.map((o) => o.enc !== undefined)).toEqual([true, false, false, false, false])
    // The full stream keeps them as they are.
    const back = decodeEvents(IDENTITY, encodeEvents(IDENTITY, piece))
    expect(back.events).toEqual(piece.events)
  })

  it('refuses a list that contradicts itself', async () => {
    const e = operations(log).find((x) => x.kind === 'transact_1x5')!
    const bytes = encodeCompact({ first: 0, leaf: e.outputs[0].leaf, events: [e] })
    const body = bytes.subarray(0, -4)
    const named = (...at: number[]) =>
      concatBytes(body, uint(at.length, 4), ...at.map((i) => uint(i, 4)))
    const counted = bytes.slice()
    counted.set(uint(2 ** 32 - 1, 4), 14)
    // An output that has its parts and is named, one named twice, one that isn't there.
    for (const wrong of [named(0), named(1, 1), named(5), counted, bytes.subarray(0, -1)]) {
      expect(await rejection(() => decodeCompact(wrong))).toBe('history piece')
    }
  })
})

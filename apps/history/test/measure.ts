// SPDX-License-Identifier: GPL-3.0-or-later
// Sizes and times of generated histories, by number of outputs. Not run in CI.
//   NODE_OPTIONS=--expose-gc pnpm --filter @galeon/history measure [outputs...]
// Two in three outputs are deposits and one is a withdrawal. A thousand of them have really sealed
// envelopes, one in a hundred to the wallet that looks for its own, and a longer history repeats
// them: every envelope has the same size and takes the same work. The rest is made up.
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  HistoryState,
  PIECE_EVENTS,
  type PieceRef,
  type WalletEvent,
  deriveKeys,
  encodeCompact,
  encodeEvents,
  formatHistoryHead,
  pieceName,
  planDeposit,
  aspPayload,
  readCompact,
  readHistory,
  seal,
  tailName,
} from '@galeon/wallet-core'
import { hintOf } from '../../../packages/wallet-core/test/compact-hint.js'
import {
  CONFIG,
  PHRASE,
  makeAsp,
  randomPhrase,
} from '../../../packages/wallet-core/test/fixture.js'
import { IDENTITY } from '../../../packages/wallet-core/test/history-files.js'
import { fromHex } from '../../../packages/wallet-core/src/bytes.js'
import { viewingSecret } from '../../../packages/wallet-core/src/opener.js'
import { Disk } from '../src/disk.js'
import { filesOf, fromDisk, refOf } from '../src/published.js'

const hash = () => randomBytes(32).toString('hex')
const seconds = (from: number) => ((performance.now() - from) / 1000).toFixed(1)
const MB = (bytes: number) => `${(bytes / 1e6).toFixed(2)} MB`
const ID = { ...IDENTITY, ...CONFIG }

const asp = await makeAsp()
const me = await deriveKeys(PHRASE, CONFIG)
const others = await Promise.all([0, 1, 2, 3].map((i) => deriveKeys(randomPhrase(i), CONFIG)))

async function operation(i: number): Promise<WalletEvent> {
  const who = i % 100 === 7 ? me : others[i % others.length]
  const time = 1_800_000_000n + BigInt(2 * i)
  const place = { height: i + 1, index: 1, tx: hash(), blockHash: hash(), final: true, time }
  const at = { ...place, chain: ID.chain, vault: ID.vault, version: ID.version }
  const { note, ...plan } = planDeposit(who, 1_000_000n + BigInt(i), BigInt(i))
  const { commitment: cm } = plan
  const to = { slot: 0, commitment: cm, pub: who.registration.pub }
  const outputs = [{ cm, time, leaf: i }]
  const envelopes = [await seal(ID, note, { role: i % 3 === 2 ? 'transfer' : 'deposit', ...to })]
  if (i % 3 === 2) {
    const nullifier = BigInt('0x' + hash()) >> 8n
    return { ...at, kind: 'transact_1x1', nullifier, amountOut: 5n, outputs, envelopes }
  }
  const sealed = { role: 'asp' as const, slot: 0, commitment: cm, pub: asp.pub }
  const aspEnvelope = await seal(ID, aspPayload({ note, ...plan }), sealed)
  const paid = { funder: who.owner, token: ID.token, value: note.value }
  return { ...at, kind: 'deposit', ...paid, outputs, envelopes, aspEnvelope }
}

const POOL = 1_000
const pool = await Promise.all(Array.from({ length: POOL }, (_, i) => operation(i)))
/** Event `i` of a history, in a block of its own. */
function eventAt(i: number): WalletEvent {
  const e = pool[i % POOL]
  if (!('outputs' in e)) throw new Error(e.kind)
  const time = 1_800_000_000n + BigInt(2 * i)
  const place = { height: i + 1, tx: hash(), blockHash: hash(), time }
  return { ...e, ...place, outputs: [{ ...e.outputs[0], time, leaf: i }] }
}

/** Most memory in use between two pieces, without what is waiting to be collected. */
async function memory(pieces: AsyncIterable<unknown>): Promise<number> {
  const used = () => {
    globalThis.gc?.()
    const { heapUsed, arrayBuffers } = process.memoryUsage()
    return heapUsed + arrayBuffers
  }
  const before = used()
  let most = 0
  for await (const _piece of pieces) most = Math.max(most, used() - before)
  return most
}

async function measure(count: number): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), 'galeon-measure-'))
  const disk = new Disk(folder)
  const [full, compact]: PieceRef[][] = [[], []]
  let tail: PieceRef | null = null
  let end: WalletEvent | undefined
  for (let first = 0; first < count; first += PIECE_EVENTS) {
    const size = Math.min(PIECE_EVENTS, count - first)
    const events = Array.from({ length: size }, (_, i) => eventAt(first + i))
    const piece = { first, leaf: first, events }
    const bytes = encodeEvents(ID, piece)
    const ref = refOf(bytes, size)
    end = events.at(-1)
    if (size < PIECE_EVENTS) {
      tail = ref
      await disk.write(tailName(ref), bytes)
      continue
    }
    const short = encodeCompact(piece)
    const shortRef = refOf(short, size)
    await disk.write(pieceName(ref), bytes)
    await disk.write(pieceName(shortRef), short)
    full.push(ref)
    compact.push(shortRef)
  }
  const block = { number: end!.height, hash: end!.blockHash }
  const head = { block, startBlock: 1, full, compact, tail }
  const sum = (pieces: readonly (PieceRef | null)[]) =>
    pieces.reduce((n, p) => n + (p?.length ?? 0), 0)
  console.log(`\n${count} generated outputs, ${filesOf(head).size} files`)
  console.log(`  head.json ${MB(formatHistoryHead(ID, head).length)}, tail ${MB(sum([tail]))}`)
  console.log(`  full, sealed ${MB(sum(full))}; compact, sealed ${MB(sum(compact))}`)

  let from = performance.now()
  const state = new HistoryState()
  for await (const events of readHistory(ID, head, fromDisk(disk))) state.add(events)
  if (state.state.state.size !== count) throw new Error('size')
  console.log(`  service: rebuild the vault's state at a start ${seconds(from)} s`)
  from = performance.now()
  let read = 0
  for await (const events of readHistory(ID, head, fromDisk(disk))) read += events.length
  if (read !== count) throw new Error('count')
  console.log(`  wallet: read the full stream ${seconds(from)} s`)
  const held = await memory(readHistory(ID, head, fromDisk(disk)))
  console.log(`  wallet: memory in use meanwhile, without keeping the events ${MB(held)}`)
  from = performance.now()
  const secret = await viewingSecret(me.view)
  const pub = fromHex(me.registration.pub)
  const token = ID.token.toString(16).padStart(40, '0').slice(0, 16)
  let reading = 0
  let found = 0
  let started = performance.now()
  for await (const outputs of readCompact(ID, head, fromDisk(disk))) {
    reading += performance.now() - started
    for (const o of outputs) if (hintOf(secret, o, pub).token === token) found++
    started = performance.now()
  }
  const looked = (performance.now() - from - reading) / 1000
  console.log(`  wallet: read the compact stream ${(reading / 1000).toFixed(1)} s`)
  console.log(
    `  wallet: look for its own, in plain JavaScript ${looked.toFixed(1)} s, ${found} found`
  )
  await rm(folder, { recursive: true })
}

const sizes = process.argv.slice(2).map(Number)
console.log(`Node ${process.version}, ${process.arch}. All of the data is generated.`)
for (const count of sizes.length ? sizes : [1_000, 10_000, 100_000]) await measure(count)

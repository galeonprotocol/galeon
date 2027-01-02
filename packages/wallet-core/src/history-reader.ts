// SPDX-License-Identifier: GPL-3.0-or-later
// Reads a vault's history from the pieces of a history service, wherever they come from. It finds
// pieces that are altered, missing, repeated or out of order. Whether the events are the vault's own
// only the vault can say: compare them with its summary at the head's block, read from a node.
import { sha256Hex } from './bytes.js'
import type { VaultIdentity } from './calls.js'
import { check } from './errors.js'
import { type WalletEvent, isOperation, spentNullifiers } from './events.js'
import { NO_HASH, type VaultState, deliveredHash, spentHash } from './final-state.js'
import {
  type CompactOutput,
  type EventPiece,
  MAX_PIECE_BYTES,
  PIECE_EVENTS,
  decodeCompact,
  decodeEvents,
  encodeCompact,
} from './history-pieces.js'
import { type Canonical, same } from './transcript.js'
import { Trees, rootOf } from './trees.js'

export const HISTORY_FORMAT = 'galeon-history-1'
/** Longest head, in characters, and most pieces in one stream: about 10 million events. */
const MAX_HEAD = 8 * 2 ** 20
const MAX_PIECES = 20_000
/** Outputs of the largest event. */
const MOST_OUTPUTS = 5

/** A file, by its SHA-256 in hex, its size in bytes and its events or outputs. */
export interface PieceRef {
  readonly sha256: string
  readonly length: number
  readonly count: number
}

/** What the service has: every event of one vault up to and including `block`. */
export interface HistoryHead {
  readonly block: { readonly number: number; readonly hash: string }
  readonly startBlock: number
  /** Sealed pieces of both streams. Piece `i` of each covers the same events. */
  readonly full: readonly PieceRef[]
  readonly compact: readonly PieceRef[]
  /** The events after the last sealed piece, in the format of the full stream. */
  readonly tail: PieceRef | null
}

export type PieceBytes = Uint8Array | AsyncIterable<Uint8Array>
/** Gets a piece by its file name. Prefer a stream, which stops when it is longer than it says. */
export type FetchPiece = (name: string, piece: PieceRef) => Promise<PieceBytes>

export const pieceName = (piece: PieceRef): string => `${piece.sha256}.bin`
export const tailName = (piece: PieceRef): string => `tail-${piece.sha256}.bin`

const isCount = (x: unknown, most: number): x is number =>
  Number.isSafeInteger(x) && Number(x) >= 0 && Number(x) <= most
const isHash = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
const address = (x: bigint): string => '0x' + x.toString(16).padStart(40, '0')

function parsePiece(x: unknown, most: number): PieceRef {
  const { sha256, length, count } = (x ?? {}) as Record<string, unknown>
  const ok = isHash(sha256) && isCount(length, MAX_PIECE_BYTES) && isCount(count, most)
  check(ok, 'history head')
  return { sha256, length, count }
}

function parsePieces(x: unknown, most: number): PieceRef[] {
  check(Array.isArray(x) && x.length <= MAX_PIECES, 'history head')
  return x.map((piece) => parsePiece(piece, most))
}

/**
 * Reads the service's `head.json`. Throws `history head` unless it is about this vault, as the
 * wallet knows it from its own settings.
 */
export function parseHistoryHead(text: string, id: VaultIdentity, startBlock: number): HistoryHead {
  check(typeof text === 'string' && text.length <= MAX_HEAD, 'history head')
  let json: Record<string, unknown>
  try {
    json = (JSON.parse(text) ?? {}) as Record<string, unknown>
  } catch {
    json = {}
  }
  const wanted = historyIdentity(id, startBlock)
  check(
    Object.entries(wanted).every(([name, value]) => json[name] === value),
    'history head'
  )
  const block = (json.block ?? {}) as Record<string, unknown>
  const { number, hash } = block
  check(isCount(number, 2 ** 48 - 1) && number >= startBlock && isHash(hash), 'history head')
  const full = parsePieces(json.full, PIECE_EVENTS)
  const compact = parsePieces(json.compact, PIECE_EVENTS * MOST_OUTPUTS)
  const tail = json.tail === null ? null : parsePiece(json.tail, MAX_PIECE_BYTES)
  // Every sealed piece is as long as the others, so that there is only one way to cut a history.
  const cut = full.every((p) => p.count === PIECE_EVENTS) && full.length === compact.length
  check(cut && tail?.count !== 0, 'history head')
  return { block: { number, hash }, startBlock, full, compact, tail }
}

/** The fields of `head.json` that say which vault it is about. */
function historyIdentity(id: VaultIdentity, startBlock: number) {
  return {
    format: HISTORY_FORMAT,
    chain: Number(id.chain),
    vault: address(id.vault),
    token: address(id.token),
    version: Number(id.version),
    configId: id.configId,
    startBlock,
  }
}

/** The text of `head.json`. */
export function formatHistoryHead(id: VaultIdentity, head: HistoryHead): string {
  const { block, startBlock, full, compact, tail } = head
  return JSON.stringify({ ...historyIdentity(id, startBlock), block, full, compact, tail })
}

/** Gets a piece whole. Stops reading as soon as it is longer than the head says. */
export async function getPiece(
  fetch: FetchPiece,
  name: string,
  piece: PieceRef
): Promise<Uint8Array> {
  const got = await fetch(name, piece)
  const out = new Uint8Array(piece.length)
  let size = 0
  const add = (chunk: Uint8Array): void => {
    check(size + chunk.length <= out.length, 'history length')
    out.set(chunk, size)
    size += chunk.length
  }
  if (got instanceof Uint8Array) add(got)
  else for await (const chunk of got) add(chunk)
  check(size === out.length, 'history length')
  check(sha256Hex(out) === piece.sha256, 'history hash')
  return out
}

/** Checks that pieces go on from each other: every event and leaf once, in the chain's order. */
export class EventOrder {
  events = 0
  leaves = 0
  #last: WalletEvent | undefined

  /** From the start, or where `after` got to. */
  constructor(
    readonly head: Pick<HistoryHead, 'block' | 'startBlock'>,
    after?: EventOrder
  ) {
    if (!after) return
    this.events = after.events
    this.leaves = after.leaves
    this.#last = after.#last
  }

  take({ first, leaf, events }: EventPiece, count = events.length): void {
    check(events.length === count, 'history count')
    check(first === this.events && leaf === this.leaves, 'history order')
    const { block, startBlock } = this.head
    for (const e of events) {
      const last = this.#last
      check(e.height >= startBlock && e.height <= block.number, 'history order')
      check(e.height !== block.number || e.blockHash === block.hash, 'history order')
      if (last) {
        const sameBlock = e.height === last.height
        check(sameBlock ? e.index > last.index : e.height > last.height, 'history order')
        check(sameBlock === (e.blockHash === last.blockHash), 'history order')
      }
      if (isOperation(e)) this.leaves += e.outputs.length
      this.#last = e
    }
    this.events += count
  }
}

/** The vault's summary, without the approved payments: the service has none of them. */
export type PublicState = Omit<VaultState, 'asp'>

/** The vault's own account of itself at the head's block, both from a node. */
export interface VaultAt {
  /** The node's block with the head's number. */
  readonly block: { readonly number: number; readonly hash: string }
  /** The summary at that block, asked by its hash. */
  readonly state: PublicState
}

/** Rebuilds the vault's state from its events, some at a time, without keeping them. */
export class HistoryState {
  readonly #trees = new Trees()
  #spent = NO_HASH
  #delivered = NO_HASH

  add(events: readonly WalletEvent[]): void {
    this.#trees.extend(events)
    this.#spent = spentHash(spentNullifiers(events), this.#spent)
    this.#delivered = deliveredHash(events, this.#delivered)
  }

  get state(): PublicState {
    const { keystore, state } = this.#trees
    return {
      keystore: { size: keystore.size, root: rootOf(keystore) },
      state: { size: state.size, root: rootOf(state) },
      nullifiers: this.#spent,
      deliveries: this.#delivered,
    }
  }

  /** Throws `final state` if there is already more than the vault has, before reading the rest. */
  checkSoFar(vault: PublicState): void {
    const ok =
      this.#trees.state.size <= vault.state.size &&
      this.#trees.keystore.size <= vault.keystore.size &&
      this.#spent.count <= vault.nullifiers.count
    check(ok, 'final state')
  }

  /** Throws `final state` unless this is what the vault says of itself. */
  check({ keystore, state, nullifiers, deliveries }: PublicState): void {
    const plain = (x: PublicState): Canonical => ({
      ...{ keystore: { ...x.keystore }, state: { ...x.state } },
      ...{ nullifiers: { ...x.nullifiers }, deliveries: { ...x.deliveries } },
    })
    const ok = same(plain(this.state), plain({ keystore, state, nullifiers, deliveries }))
    check(ok, 'final state')
  }
}

/**
 * Every event up to the head's block, one piece at a time, as reading the chain gives them. Throws
 * if any piece isn't what the head says or doesn't go on from the one before. Act on nothing until
 * it ends without an error, and only then with `vault`. Without it nobody has said that the events or
 * the head's block are real: check the block with a node, and the events with `verifyHistory`.
 */
export async function* readHistory(
  id: VaultIdentity,
  head: HistoryHead,
  fetch: FetchPiece,
  vault?: VaultAt
): AsyncGenerator<readonly WalletEvent[], void, undefined> {
  // A false number would leave out every block up to it, because the wallet reads on from there.
  const { number, hash } = head.block
  check(!vault || (vault.block.number === number && vault.block.hash === hash), 'history block')
  const order = new EventOrder(head)
  const state = vault && new HistoryState()
  // First, because the service keeps it only for a while. Sealed pieces stay.
  const tail = head.tail && (await getPiece(fetch, tailName(head.tail), head.tail))
  const read = (bytes: Uint8Array, piece: PieceRef): EventPiece => {
    const found = decodeEvents(id, bytes)
    order.take(found, piece.count)
    if (state && vault) {
      state.add(found.events)
      state.checkSoFar(vault.state)
    }
    return found
  }
  for (const [i, piece] of head.full.entries()) {
    const found = read(await getPiece(fetch, pieceName(piece), piece), piece)
    // Nothing else ties the compact list to the events.
    const short = encodeCompact(found)
    const { sha256, length, count } = head.compact[i]
    const outputs = found.events.reduce((n, e) => n + (isOperation(e) ? e.outputs.length : 0), 0)
    const ok = sha256Hex(short) === sha256 && short.length === length && outputs === count
    check(ok, 'compact piece')
    yield found.events
  }
  if (head.tail && tail) yield read(tail, head.tail).events
  if (state && vault) state.check(vault.state)
}

/**
 * Every output up to the head's block, some at a time, from the compact stream and the tail. Nothing
 * here can be compared with the vault, so what it says is a hint until the whole envelope opens, and
 * what it leaves out may exist. Whether the full stream is read must not depend on what is found here,
 * because the server sees it.
 */
export async function* readCompact(
  id: VaultIdentity,
  head: HistoryHead,
  fetch: FetchPiece
): AsyncGenerator<readonly CompactOutput[], void, undefined> {
  const last = head.tail && (await getPiece(fetch, tailName(head.tail), head.tail))
  let leaves = 0
  let events = 0
  const read = (bytes: Uint8Array, count?: number): readonly CompactOutput[] => {
    const { first, leaf, outputs } = decodeCompact(bytes)
    check(count === undefined || outputs.length === count, 'history count')
    check(first === events && leaf === leaves, 'history order')
    leaves += outputs.length
    return outputs
  }
  for (const piece of head.compact) {
    yield read(await getPiece(fetch, pieceName(piece), piece), piece.count)
    events += PIECE_EVENTS
  }
  if (!head.tail || !last) return
  const tail = decodeEvents(id, last)
  check(tail.events.length === head.tail.count, 'history count')
  yield read(encodeCompact(tail))
}

// SPDX-License-Identifier: GPL-3.0-or-later
// The files of a history service, made from generated events, in memory.
import {
  type EventPiece,
  type FetchPiece,
  type HistoryHead,
  type PieceRef,
  type VaultIdentity,
  type WalletEvent,
  PIECE_EVENTS,
  encodeCompact,
  encodeEvents,
  isOperation,
  pieceName,
  tailName,
} from '../src/index.js'
import { randomBytes, sha256Hex, toBigInt, toHex } from '../src/bytes.js'
import { CONFIG } from './fixture.js'

export const IDENTITY: VaultIdentity = { ...CONFIG, configId: 'c0'.repeat(32) }

/**
 * The events a vault's own logs give: no receipts or approvals, no proof data, no time where the
 * contract gives none, and leaves without gaps. Envelopes and hashes stay as they were.
 */
export function asRead(log: readonly WalletEvent[], id: VaultIdentity = IDENTITY): WalletEvent[] {
  let leaf = 0
  const { chain, vault, version } = id
  return log.flatMap((e): WalletEvent[] => {
    if (e.kind === 'receipt' || e.kind === 'admit') return []
    const at = { ...e, chain, vault, version }
    if (!isOperation(at)) return [{ ...at, time: 0n }]
    const { context: _context, publicSignals: _signals, ...rest } = at
    return [{ ...rest, outputs: rest.outputs.map((o) => ({ ...o, leaf: leaf++ })) }]
  })
}

/** `log` with exits of random notes after each event, to reach `count` events. They are cheap. */
export function padded(log: readonly WalletEvent[], count: number): WalletEvent[] {
  const extra = Math.ceil((count - log.length) / log.length)
  const all = log.flatMap((e) => [
    e,
    ...Array.from({ length: extra }, (): WalletEvent => {
      const { chain, vault, version } = e
      const [tx, blockHash] = [toHex(randomBytes(32)), toHex(randomBytes(32))]
      const nullifier = toBigInt(randomBytes(31))
      const at = { height: 0, tx, blockHash, index: 0, final: true, chain, vault, version }
      return { ...at, kind: 'exit', time: 0n, nullifier }
    }),
  ])
  return all.slice(0, count).map((e, i) => ({ ...e, height: i + 1 }))
}

export interface Files {
  readonly head: HistoryHead
  readonly files: Map<string, Uint8Array>
}

export const refOf = (bytes: Uint8Array, count: number): PieceRef => ({
  sha256: sha256Hex(bytes),
  length: bytes.length,
  count,
})
export const leavesOf = (events: readonly WalletEvent[]): number =>
  events.reduce((sum, e) => sum + (isOperation(e) ? e.outputs.length : 0), 0)

/** Cuts a history as the service does, with every whole piece sealed. */
export function cut(log: readonly WalletEvent[], id: VaultIdentity = IDENTITY): Files {
  const files = new Map<string, Uint8Array>()
  const full: PieceRef[] = []
  const compact: PieceRef[] = []
  let tail: PieceRef | null = null
  let leaf = 0
  for (let first = 0; first < log.length; first += PIECE_EVENTS) {
    const events = log.slice(first, first + PIECE_EVENTS)
    const piece: EventPiece = { first, leaf, events }
    const bytes = encodeEvents(id, piece)
    const ref = refOf(bytes, events.length)
    leaf += leavesOf(events)
    if (events.length < PIECE_EVENTS) {
      tail = ref
      files.set(tailName(ref), bytes)
      continue
    }
    const short = encodeCompact(piece)
    const shortRef = refOf(short, leavesOf(events))
    full.push(ref)
    compact.push(shortRef)
    files.set(pieceName(ref), bytes).set(pieceName(shortRef), short)
  }
  const end = log[log.length - 1]
  const block = { number: end.height, hash: end.blockHash }
  return { head: { block, startBlock: 1, full, compact, tail }, files }
}

/** Gives files in small chunks, as a network does. */
export const from =
  ({ files }: Pick<Files, 'files'>, chunk = 10_000): FetchPiece =>
  async (name) => {
    const bytes = files.get(name)
    if (!bytes) throw new Error('404')
    return (async function* () {
      for (let i = 0; i < bytes.length; i += chunk) yield bytes.subarray(i, i + chunk)
    })()
  }

export async function all<T>(pieces: AsyncIterable<readonly T[]>): Promise<T[]> {
  const out: T[] = []
  for await (const piece of pieces) out.push(...piece)
  return out
}

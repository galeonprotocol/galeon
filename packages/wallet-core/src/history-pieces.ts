// SPDX-License-Identifier: GPL-3.0-or-later
// The files of a history service, byte by byte. apps/history/README.md describes the format. Every
// number is big-endian, and each list of events has one encoding only.
import { concatBytes, fromHex, toBigInt, toHex, uint, utf8ToBytes } from './bytes.js'
import type { VaultIdentity } from './calls.js'
import { checkHeader } from './envelope.js'
import { check } from './errors.js'
import {
  type EventPosition,
  type OperationEvent,
  type WalletEvent,
  isOperation,
  operations,
} from './events.js'

/** Events in every sealed piece. */
export const PIECE_EVENTS = 512
/** Largest piece a reader takes. */
export const MAX_PIECE_BYTES = 4 * 2 ** 20
/** Ephemeral key (32), ciphertext bytes 32 to 55 (24) and commitment (32). */
export const COMPACT_ENTRY_SIZE = 88

const MAGIC = utf8ToBytes('GLNH')
const FORMAT = 1
const STREAM = { full: 1, compact: 2 } as const
/** Magic, format, stream, first event, first leaf and count. */
const PIECE_HEADER = 4 + 1 + 1 + 4 + 4 + 4
const KIND = { key: 1, deposit: 2, transact_1x1: 3, transact_1x5: 4, exit: 5 } as const
const KINDS = new Map<number, keyof typeof KIND>(
  Object.entries(KIND).map(([name, id]) => [id, name as keyof typeof KIND])
)
const OUTPUTS = { deposit: 1, transact_1x1: 1, transact_1x5: 5 } as const
/** Where the compact part sits in an envelope: its key, and the amount and the token's start. */
const ENC_AT = 2
const PART_AT = 66 + 32
const PART = 24

/** Events as they sit in one piece. */
export interface EventPiece {
  /** Place of the first event in the whole history, and the next leaf of the state tree. */
  readonly first: number
  readonly leaf: number
  readonly events: readonly WalletEvent[]
}

/**
 * One output of the compact list. Without `enc` and `part`, its envelope has another version, key
 * type or size, so a wallet has to read it in full.
 */
export interface CompactOutput {
  readonly leaf: number
  readonly commitment: bigint
  readonly enc?: Uint8Array
  /** Ciphertext bytes 32 to 55: the amount (16), then the first 8 bytes of the token. */
  readonly part?: Uint8Array
}

const BAD = 'history event'
const header = (stream: number, first: number, leaf: number, count: number): Uint8Array =>
  concatBytes(
    MAGIC,
    uint(FORMAT, 1),
    uint(stream, 1),
    uint(first, 4),
    uint(leaf, 4),
    uint(count, 4)
  )

function fixed(hex: string, size: number): Uint8Array {
  check(typeof hex === 'string' && hex.length === 2 * size && /^[0-9a-f]*$/.test(hex), BAD)
  return fromHex(hex)
}
function variable(hex: string): Uint8Array {
  check(typeof hex === 'string' && /^([0-9a-f]{2})*$/.test(hex), BAD)
  const bytes = fromHex(hex)
  check(bytes.length < 2 ** 16, BAD)
  return concatBytes(uint(bytes.length, 2), bytes)
}

function operationParts(id: VaultIdentity, e: OperationEvent, leaf: number): Uint8Array[] {
  const count = OUTPUTS[e.kind]
  check(e.outputs.length === count && e.envelopes.length === count, BAD)
  // The chain's own events have neither, and the format has no place for them.
  check(e.publicSignals === undefined && e.context === undefined, BAD)
  const outputs = e.outputs.flatMap((o, i) => {
    check(o.leaf === leaf + i && o.time === e.time, BAD)
    return [uint(o.cm), variable(e.envelopes[i])]
  })
  if (e.kind !== 'deposit')
    return [uint(e.time, 8), uint(e.nullifier), uint(e.amountOut), ...outputs]
  check(e.token === id.token, BAD)
  const paid = [uint(e.funder, 20), uint(e.value)]
  return [uint(e.time, 8), ...paid, ...outputs, variable(e.aspEnvelope)]
}

function eventParts(id: VaultIdentity, e: WalletEvent, leaf: number): Uint8Array[] {
  check(e.chain === id.chain && e.vault === id.vault && e.version === id.version && e.final, BAD)
  check(e.kind !== 'receipt' && e.kind !== 'admit', BAD)
  const place = [uint(e.height, 6), uint(e.index, 4), fixed(e.blockHash, 32), fixed(e.tx, 32)]
  const start = [uint(KIND[e.kind], 1), ...place]
  if (isOperation(e)) return [...start, ...operationParts(id, e, leaf)]
  // A registration and an exit say nothing of their time, so a vault's reader leaves it at zero.
  check(e.time === 0n, BAD)
  if (e.kind === 'exit') return [...start, uint(e.nullifier)]
  return [...start, uint(e.owner, 20), uint(e.nkh), uint(e.auth), fixed(e.pub, 32)]
}

/** A piece of the full stream. Takes only events as a vault's reader gives them. */
export function encodeEvents(id: VaultIdentity, { first, leaf, events }: EventPiece): Uint8Array {
  const parts = [header(STREAM.full, first, leaf, events.length)]
  let next = leaf
  for (const e of events) {
    parts.push(...eventParts(id, e, next))
    if (isOperation(e)) next += e.outputs.length
  }
  return concatBytes(...parts)
}

/** Reads bytes in order, and refuses to read past the end. */
class Bytes {
  #at = 0
  constructor(readonly all: Uint8Array) {}

  take(size: number): Uint8Array {
    check(this.#at + size <= this.all.length, 'history piece')
    return this.all.subarray(this.#at, (this.#at += size))
  }
  big = (size = 32): bigint => toBigInt(this.take(size))
  number = (size: number): number => Number(this.big(size))
  hex = (size: number): string => toHex(this.take(size))
  variable = (): string => this.hex(this.number(2))
  end(): void {
    check(this.#at === this.all.length, 'history piece')
  }
}

function readHeader(b: Bytes, stream: number) {
  check(toHex(b.take(4)) === toHex(MAGIC), 'history piece')
  check(b.number(1) === FORMAT && b.number(1) === stream, 'history piece')
  return { first: b.number(4), leaf: b.number(4), count: b.number(4) }
}

function readEvent(id: VaultIdentity, b: Bytes, leaf: number): WalletEvent {
  const kind = KINDS.get(b.number(1))
  check(kind, 'history piece')
  const [height, index, blockHash, tx] = [b.number(6), b.number(4), b.hex(32), b.hex(32)]
  const { chain, vault, version } = id
  const place = { height, tx, index, blockHash, final: true, chain, vault, version }
  const at = (time: bigint): EventPosition => ({ ...place, time })
  if (kind === 'exit') return { ...at(0n), kind, nullifier: b.big() }
  if (kind === 'key') {
    return { ...at(0n), kind, owner: b.big(20), nkh: b.big(), auth: b.big(), pub: b.hex(32) }
  }
  const time = b.big(8)
  const [who, amount] = [b.big(kind === 'deposit' ? 20 : 32), b.big()]
  const outputs: { cm: bigint; time: bigint; leaf: number }[] = []
  const envelopes: string[] = []
  for (let i = 0; i < OUTPUTS[kind]; i++) {
    outputs.push({ cm: b.big(), time, leaf: leaf + i })
    envelopes.push(b.variable())
  }
  if (kind !== 'deposit')
    return { ...at(time), kind, nullifier: who, amountOut: amount, outputs, envelopes }
  const paid = { funder: who, token: id.token, value: amount }
  return { ...at(time), kind, ...paid, outputs, envelopes, aspEnvelope: b.variable() }
}

/** Reads a piece of the full stream. Throws `history piece` unless every byte has its place. */
export function decodeEvents(id: VaultIdentity, bytes: Uint8Array): EventPiece {
  const b = new Bytes(bytes)
  const { first, leaf, count } = readHeader(b, STREAM.full)
  const events: WalletEvent[] = []
  let next = leaf
  for (let i = 0; i < count; i++) {
    const e = readEvent(id, b, next)
    if (isOperation(e)) next += e.outputs.length
    events.push(e)
  }
  b.end()
  return { first, leaf, events }
}

/** The envelope's bytes, or `null` if this format of the list has no place for it. */
function known(envelope: string): Uint8Array | null {
  try {
    checkHeader(envelope)
  } catch {
    return null
  }
  return fromHex(envelope)
}

/** The outputs of a piece of events, as a piece of the compact stream. */
export function encodeCompact({ first, leaf, events }: EventPiece): Uint8Array {
  const entries: Uint8Array[] = []
  const whole: Uint8Array[] = []
  for (const e of operations(events)) {
    e.outputs.forEach(({ cm }, slot) => {
      const wire = known(e.envelopes[slot])
      if (!wire) whole.push(uint(entries.length, 4))
      const parts = wire
        ? [wire.subarray(ENC_AT, ENC_AT + 32), wire.subarray(PART_AT, PART_AT + PART)]
        : [new Uint8Array(32 + PART)]
      entries.push(concatBytes(...parts, uint(cm)))
    })
  }
  const head = header(STREAM.compact, first, leaf, entries.length)
  return concatBytes(head, ...entries, uint(whole.length, 4), ...whole)
}

/** Reads a piece of the compact stream. The bytes of each output are views into `bytes`. */
export function decodeCompact(bytes: Uint8Array): {
  readonly first: number
  readonly leaf: number
  readonly outputs: readonly CompactOutput[]
} {
  const b = new Bytes(bytes)
  const { first, leaf, count } = readHeader(b, STREAM.compact)
  // Before anything else, so that a made-up count costs nothing.
  check(bytes.length >= PIECE_HEADER + count * COMPACT_ENTRY_SIZE + 4, 'history piece')
  const entries = b.take(count * COMPACT_ENTRY_SIZE)
  const whole = new Set<number>()
  let last = -1
  for (let left = b.number(4); left > 0; left--) {
    const i = b.number(4)
    check(i > last && i < count, 'history piece')
    whole.add((last = i))
  }
  b.end()
  const outputs = Array.from({ length: count }, (_, i): CompactOutput => {
    const entry = entries.subarray(i * COMPACT_ENTRY_SIZE, (i + 1) * COMPACT_ENTRY_SIZE)
    const place = { leaf: leaf + i, commitment: toBigInt(entry.subarray(32 + PART)) }
    if (!whole.has(i))
      return { ...place, enc: entry.subarray(0, 32), part: entry.subarray(32, 32 + PART) }
    check(
      entry.subarray(0, 32 + PART).every((x) => x === 0),
      'history piece'
    )
    return place
  })
  return { first, leaf, outputs }
}

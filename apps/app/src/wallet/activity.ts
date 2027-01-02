// SPDX-License-Identifier: GPL-3.0-or-later
// What came into a wallet and what went out, rebuilt from the vault's history alone. So it is the
// same after coming back with the 12 words, and nothing in it is remembered or guessed.
import { type FoundNote, type NoteRow, type WalletEvent, isSpend } from '@galeon/wallet-core'

/**
 * A payment is `waiting` until it is approved, then `ready`. It is `taken` if it was never approved
 * and its owner took it out in the open.
 */
export type PaymentState = 'waiting' | 'ready' | 'taken'

interface Entry {
  /** The same in every read of the same chain. */
  readonly id: string
  readonly amount: bigint
  /** Seconds since 1970. Missing when the history doesn't say. */
  readonly time?: bigint
  /** Transaction hash, without `0x`. */
  readonly tx: string
}
export type Activity =
  | (Entry & { readonly kind: 'received'; readonly state: PaymentState })
  /**
   * The vault's event names the destination, but the history the app reads drops it, so it isn't
   * here. `paidOut` if all of `amount` was paid to an address. Otherwise some or all of it went to
   * someone inside the vault, or to a fee, and no one can look up where.
   */
  | (Entry & { readonly kind: 'sent'; readonly paidOut: boolean })
  /** Taken out in the open. The vault pays nobody but the owner. */
  | (Entry & { readonly kind: 'public'; readonly destination: bigint })

export interface ActivitySource {
  readonly owner: bigint
  readonly log: readonly WalletEvent[]
  /** The wallet's notes, and the same ones with their nullifiers. */
  readonly found: readonly FoundNote[]
  readonly rows: readonly NoteRow[]
  readonly approved: (note: FoundNote['note']) => boolean
  /** Time of an event that carries none, if it is known. */
  readonly timeOf: (event: WalletEvent) => bigint | undefined
}

/** An entry and its place in the chain. */
interface Placed {
  readonly at: readonly [height: number, index: number, slot: number]
  readonly entry: Activity
}
/** One of the wallet's notes, and the event that spent it. */
interface Spent {
  readonly row: NoteRow
  readonly event: WalletEvent
}

const keyOf = ({ tx, index }: Pick<WalletEvent, 'tx' | 'index'>): string => `${tx}:${index}`

/** Largest time a device can write as a date, in seconds. */
const LAST_TIME = 8_640_000_000_000n
/** A time that can't be one is left out. */
const timed = (time: bigint | undefined): { readonly time?: bigint } =>
  time !== undefined && time > 0n && time <= LAST_TIME ? { time } : {}

function spentBy({ log, rows }: ActivitySource): readonly Spent[] {
  const own = new Map(rows.map((row) => [row.nullifier, row]))
  return log.flatMap((event) => {
    const row = isSpend(event) || event.kind === 'exit' ? own.get(event.nullifier) : undefined
    return row ? [{ row, event }] : []
  })
}

/** Every payment. What a withdrawal of this wallet left over isn't one. */
function received({ log, found, approved }: ActivitySource, spent: readonly Spent[]): Placed[] {
  const events = new Map(log.map((e) => [keyOf(e), e]))
  const own = new Set(spent.map(({ event }) => keyOf(event)))
  const ends = new Map(spent.map(({ row, event }) => [row.commitment, event.kind]))
  return found.flatMap(({ note, commitment, at }) => {
    const event = events.get(keyOf(at))
    if (!event || own.has(keyOf(at))) return []
    const end = ends.get(commitment)
    // The vault takes only approved payments in private, so one that left that way was approved,
    // also when the list of approvals can't be read now.
    const ready = approved(note) || (end !== undefined && end !== 'exit')
    const state = ready ? 'ready' : end ? 'taken' : 'waiting'
    const entry = {
      id: `${keyOf(at)}:${at.slot}`,
      amount: note.value,
      tx: at.tx,
      ...timed(event.time),
    }
    return [{ at: [at.height, at.index, at.slot], entry: { ...entry, kind: 'received', state } }]
  })
}

/** Everything that left the wallet: what each note held, less what came back from spending it. */
function gone({ owner, found, timeOf }: ActivitySource, spent: readonly Spent[]): Placed[] {
  const back = new Map<string, bigint>()
  for (const { at, note } of found) {
    back.set(keyOf(at), (back.get(keyOf(at)) ?? 0n) + note.value)
  }
  return spent.map(({ row, event }) => {
    const id = keyOf(event)
    const amount = row.note.value - (back.get(id) ?? 0n)
    const time = event.time > 0n ? event.time : timeOf(event)
    const entry = { id, amount, tx: event.tx, ...timed(time) }
    const paidOut = isSpend(event) && event.amountOut === amount
    const inPublic = event.kind === 'exit'
    return {
      at: [event.height, event.index, 0],
      entry: inPublic
        ? { ...entry, kind: 'public', destination: owner }
        : { ...entry, kind: 'sent', paidOut },
    }
  })
}

/** Newest first. What came in less what went out is the balance. */
export function activityOf(source: ActivitySource): readonly Activity[] {
  const spent = spentBy(source)
  return [...received(source, spent), ...gone(source, spent)]
    .filter(({ entry }) => entry.amount > 0n)
    .sort(({ at: a }, { at: b }) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])
    .map(({ entry }) => entry)
}

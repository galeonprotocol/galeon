// SPDX-License-Identifier: GPL-3.0-or-later
// Rebuilds the vault's state from the files on the disk, with the wallet's own reader, and compares
// it with what the vault says of itself. It keeps the state between two checks, so each one reads only
// the pieces that are new.
import {
  type FetchPiece,
  type HistoryHead,
  type PieceRef,
  type PublicState,
  type VaultIdentity,
  type WalletEvent,
  EventOrder,
  HistoryState,
  WalletError,
  decodeEvents,
  encodeCompact,
  encodeEvents,
  getPiece,
  pieceName,
  tailName,
} from '@galeon/wallet-core'
import { sha256 } from './published.js'

/** One event, to compare it with the one that took its place. */
type Print = string

export class Checker {
  #state = new HistoryState()
  /** Where the sealed pieces that the state has end. */
  #order: EventOrder | undefined
  #sealed: string[] = []
  /** The events after them that the state has too. */
  #after: Print[] = []

  constructor(readonly fetch: FetchPiece) {}

  reset(): void {
    this.#state = new HistoryState()
    this.#order = undefined
    this.#sealed = []
    this.#after = []
  }

  /** Throws a `WalletError` unless the files of `head` give exactly the state `vault`. */
  async check(id: VaultIdentity, head: HistoryHead, vault: PublicState): Promise<void> {
    try {
      if (!this.#goesOn(head) || !(await this.#add(id, head))) {
        // Something that the state has is gone, such as a block that was replaced.
        this.reset()
        await this.#add(id, head)
      }
      this.#state.check(vault)
    } catch (err) {
      this.reset()
      throw err
    }
  }

  #goesOn({ full }: HistoryHead): boolean {
    return this.#sealed.every((sha256, i) => full[i]?.sha256 === sha256)
  }

  /** Adds what is new. Gives `false` if the events don't go on from the ones it has. */
  async #add(id: VaultIdentity, head: HistoryHead): Promise<boolean> {
    const had = this.#after
    let seen = 0
    const add = (events: readonly WalletEvent[]): boolean => {
      const known = Math.min(events.length, had.length - seen)
      for (let i = 0; i < known; i++) {
        if (printOf(id, events[i]) !== had[seen + i]) return false
      }
      seen += known
      this.#state.add(events.slice(known))
      return true
    }
    this.#order = new EventOrder(head, this.#order)
    for (let i = this.#sealed.length; i < head.full.length; i++) {
      const events = await this.#piece(id, head.full[i], head.compact[i], this.#order)
      if (!add(events)) return false
      this.#sealed.push(head.full[i].sha256)
    }
    const tail = head.tail ? await this.#tail(id, head, head.tail) : []
    // A shorter tail means that events went away.
    if (!add(tail) || seen < had.length) return false
    this.#after = tail.map((e) => printOf(id, e))
    return true
  }

  /** The events of a sealed piece. Its compact piece has to say the same. */
  async #piece(id: VaultIdentity, full: PieceRef, compact: PieceRef, order: EventOrder) {
    const piece = decodeEvents(id, await getPiece(this.fetch, pieceName(full), full))
    order.take(piece, full.count)
    const short = await getPiece(this.fetch, pieceName(compact), compact)
    if (Buffer.compare(short, encodeCompact(piece)) !== 0) throw new WalletError('compact piece')
    return piece.events
  }

  async #tail(id: VaultIdentity, head: HistoryHead, tail: PieceRef) {
    const piece = decodeEvents(id, await getPiece(this.fetch, tailName(tail), tail))
    new EventOrder(head, this.#order).take(piece, tail.count)
    return piece.events
  }
}

/** The leaf isn't in it, and doesn't need to be: the events before this one are the same. */
function printOf(id: VaultIdentity, e: WalletEvent): Print {
  const leaf = 'outputs' in e ? e.outputs[0].leaf : 0
  return sha256(encodeEvents(id, { first: 0, leaf, events: [e] }))
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Reads the vault's logs and cuts them into pieces. Only settled blocks go into a sealed piece. What
// comes after them is read again each time, so a reorganisation needs nothing special.
import {
  type PieceRef,
  type VaultIdentity,
  type WalletEvent,
  PIECE_EVENTS,
  decodeEvents,
  encodeCompact,
  encodeEvents,
  getPiece,
  isOperation,
  pieceName,
  tailName,
} from '@galeon/wallet-core'
import type { Disk } from './disk.js'
import { type Published, type Settled, fromDisk, refOf } from './published.js'
import {
  type Block,
  type RawLog,
  ConnectionError,
  MOST_PAGES,
  type Rpc,
  galeonVault,
  walletEvents,
} from './vault.js'

/** Most events in the tail. With more, the history ends at an earlier block. */
export const TAIL_EVENTS = 4 * PIECE_EVENTS

/** The chain or the node contradicts what was read before. */
export class ChangedError extends Error {
  override readonly name = 'ChangedError'
}

/** Reading up to there would take more requests than any real chain needs. */
export class TooFarError extends Error {
  override readonly name = 'TooFarError'
  constructor() {
    super('the chain is too far ahead for HISTORY_LOG_RANGE')
  }
}

/** What has been read of the chain so far. Nobody has compared it with the vault yet. */
export interface Draft {
  readonly id: VaultIdentity
  readonly startBlock: number
  readonly full: PieceRef[]
  readonly compact: PieceRef[]
  /** Leaves before `rest`. */
  leaves: number
  /** Settled events that don't fill a piece yet. */
  rest: WalletEvent[]
  settled: Settled | null
}

/** The whole history up to a block: the draft's pieces, and the events after them. */
export interface Reading {
  readonly at: Block
  readonly after: readonly WalletEvent[]
}

export const emptyDraft = (id: VaultIdentity, startBlock: number): Draft => ({
  ...{ id, startBlock, full: [], compact: [], leaves: 0, rest: [], settled: null },
})

/** Goes on from what was published, which did match the vault. */
export async function draftOf(disk: Disk, published: Published): Promise<Draft> {
  const { id, head, settled, settledInTail } = published
  const { startBlock, full, compact, tail } = head
  const bytes = tail && (await getPiece(fromDisk(disk), tailName(tail), tail))
  const rest = bytes ? decodeEvents(id, bytes).events.slice(0, settledInTail) : []
  const leaves = compact.reduce((sum, piece) => sum + piece.count, 0)
  return { id, startBlock, full: [...full], compact: [...compact], leaves, rest, settled }
}

export class Follower {
  /** Blocks to ask for at once. It shrinks when the node fails, since a busy range can be too much. */
  #range: number

  constructor(
    readonly rpc: Rpc,
    readonly disk: Disk,
    readonly blocksBehind: number
  ) {
    this.#range = rpc.logRange
  }

  /** Reads on from the draft, and keeps in it every settled page, so that a failure loses little. */
  async read(draft: Draft, latest: Block): Promise<Reading> {
    const { rpc } = this
    const finalized = await rpc.block('finalized')
    if (finalized.number > latest.number) throw new ConnectionError()
    await this.#sameBranch(draft)
    await this.#settle(draft, finalized)
    const done = draft.settled?.number ?? draft.startBlock - 1
    if (latest.number < done) throw new ConnectionError()
    const at = await rpc.block(Math.max(latest.number - this.blocksBehind, done, draft.startBlock))
    const after = [...draft.rest]
    for (let from = done + 1; from <= at.number && after.length <= TAIL_EVENTS;) {
      const page = await this.#page(draft.id, from, at)
      after.push(...page.events)
      from = page.end.number + 1
    }
    if (after.length <= TAIL_EVENTS) return { at, after }
    // Never in the middle of a block.
    const first = after[TAIL_EVENTS].height
    const before = await rpc.block(first - 1)
    return { at: before, after: after.filter((e) => e.height < first) }
  }

  async #sameBranch({ settled }: Draft): Promise<void> {
    if (!settled) return
    const { hash } = await this.rpc.block(settled.number)
    if (hash !== settled.hash) throw new ChangedError('a settled block changed')
  }

  async #settle(draft: Draft, finalized: Block): Promise<void> {
    const next = () => (draft.settled?.number ?? draft.startBlock - 1) + 1
    // What a full disk kept from being sealed the last time.
    await this.#seal(draft)
    while (next() <= finalized.number) {
      const { events, end } = await this.#page(draft.id, next(), finalized)
      draft.rest.push(...events)
      draft.settled = end
      await this.#seal(draft)
    }
  }

  /** The events of some blocks up to `to` at most. */
  async #page(id: VaultIdentity, from: number, to: Block) {
    const { rpc } = this
    if ((to.number - from) / rpc.logRange > MOST_PAGES) throw new TooFarError()
    const last = Math.min(to.number, from + this.#range - 1)
    const raw: RawLog[] = []
    try {
      for await (const { logs } of rpc.pages(id.vault, from, last)) raw.push(...logs)
    } catch (err) {
      this.#range = Math.max(1, this.#range >> 1)
      throw err
    }
    this.#range = Math.min(rpc.logRange, this.#range * 2)
    // Logs are asked for by number, so the block has to be the same one after.
    const { number, hash } = await rpc.block(last)
    if (last === to.number && hash !== to.hash) throw new ConnectionError()
    const logs = raw.flatMap((one) => {
      const log = galeonVault.decodeLog(one)
      return log ? [{ raw: one, log }] : []
    })
    return { events: walletEvents(id, logs), end: { number, hash } }
  }

  /** Writes every whole piece that the settled events make. */
  async #seal(draft: Draft): Promise<void> {
    while (draft.rest.length >= PIECE_EVENTS) await this.#sealOne(draft)
  }

  /** Writes the next piece of both streams. The draft changes only when both are on the disk. */
  async #sealOne(draft: Draft): Promise<void> {
    const { id, full, compact, leaves: leaf } = draft
    const events = draft.rest.slice(0, PIECE_EVENTS)
    const piece = { first: full.length * PIECE_EVENTS, leaf, events }
    const count = events.reduce((sum, e) => sum + (isOperation(e) ? e.outputs.length : 0), 0)
    const [bytes, short] = [encodeEvents(id, piece), encodeCompact(piece)]
    const [ref, shortRef] = [refOf(bytes, events.length), refOf(short, count)]
    await this.disk.write(pieceName(ref), bytes)
    await this.disk.write(pieceName(shortRef), short)
    full.push(ref)
    compact.push(shortRef)
    draft.leaves += count
    draft.rest = draft.rest.slice(PIECE_EVENTS)
  }
}

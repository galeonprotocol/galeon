// SPDX-License-Identifier: GPL-3.0-or-later
// The vault's events up to a block, from earlier reads, the copy on the device and the node. A read
// that ran out of time leaves what it got, so they may be unchecked: every read checks all of them.
import type { VaultIdentity, WalletEvent } from '@galeon/wallet-core'
import { ConnectionError } from '../vault/vault.js'
import type { VaultBinding } from './binding.js'
import { walletEvents } from './events.js'
import { type Block, MOST_PAGES, type RawLog, type Rpc } from './rpc.js'
import { COPY_STEP, type MoreLogs, type StoredLogs } from './stored-logs.js'

/** Events up to and including block `read`. */
export interface Known {
  readonly events: readonly WalletEvent[]
  readonly read: number
  /** Hash of block `read`. Missing before the first read. */
  readonly hash?: string
  /** The logs that the copy on the device doesn't have yet. */
  readonly unsaved: readonly RawLog[]
}

/** Pages of logs after which a long read keeps what it has. */
const PAGES_KEPT = 8

export interface VaultLogsOptions {
  readonly identity: VaultIdentity
  /** The vault's deployment block. */
  readonly startBlock: number
  readonly decodeLog: VaultBinding['decodeLog']
  /** The copy on the device, if there is to be one. */
  readonly stored?: StoredLogs
}

export class VaultLogs {
  readonly #options: VaultLogsOptions
  readonly #nothing: Known
  #known: Known
  /** What was known up to a finalized block, as in the copy. To go back to when `#known` is wrong. */
  #base: Known | undefined
  #opening: Promise<void> | undefined
  /** Last block of the copy on the device, and whether the copy has to be made anew. */
  #saved: number
  #renew = true
  /** Changes when what was known turns out to be wrong. */
  #turn = 0
  #settling = false
  /** Storage works, as far as anyone knows. */
  #keeps: boolean

  constructor(options: VaultLogsOptions) {
    this.#options = options
    this.#nothing = { events: [], read: options.startBlock - 1, unsaved: [] }
    this.#known = this.#nothing
    this.#saved = this.#nothing.read
    this.#keeps = options.stored !== undefined
  }

  /** Looks for the copy on the device, the first time. */
  open(): Promise<void> {
    this.#opening ??= this.#open()
    return this.#opening
  }

  async #open(): Promise<void> {
    const copy = await this.#options.stored?.load()
    if (!copy) return
    try {
      const { read, hash } = copy
      const events = this.#events(copy.logs)
      this.#base = this.#known = { events, read, hash, unsaved: [] }
      this.#saved = read
      this.#renew = false
    } catch {
      // Logs that make no sense together. They are read again.
    }
  }

  /** What to carry on from: the latest of what is known whose last block is still in the chain. */
  async start(rpc: Rpc, at: Block): Promise<Known> {
    for (;;) {
      const known = this.#known
      if (known.hash === undefined) return known
      if (known.read <= at.number) {
        const { hash } = known.read === at.number ? at : await rpc.block(known.read)
        if (hash === known.hash) return known
      } else if (known !== this.#base) return known
      // A node can be a little behind, but not behind what was final long ago.
      this.forget(known)
    }
  }

  /**
   * Drops what turned out to be wrong: first what came after the base, and then the base too. Then
   * the copy on the device is made anew, once a read from nothing is checked. Says whether there was
   * anything to drop, so that reading again can help.
   */
  forget(known: Known): boolean {
    if (known !== this.#nothing && this.#base && known !== this.#base) {
      this.#known = this.#base
      return true
    }
    this.#known = this.#nothing
    if (known === this.#nothing) return false
    this.#base = undefined
    this.#renew = true
    this.#turn++
    return true
  }

  /**
   * The known events and the new ones, up to a block. They are asked for by number, so its hash has
   * to be the same after.
   */
  async upTo(rpc: Rpc, known: Known, at: Block): Promise<Known> {
    const end = { read: at.number, hash: at.hash }
    if (known.read >= at.number) {
      if (known.read === at.number) return { ...known, ...end }
      // What is known reaches further than this block, and the summary is for this one.
      const events = known.events.filter((e) => e.height <= at.number)
      const unsaved = known.unsaved.filter((log) => log.blockNumber <= at.number)
      return { events, unsaved, ...end }
    }
    if ((at.number - known.read) / rpc.logRange > MOST_PAGES) throw new ConnectionError()
    const vault = this.#options.identity.vault
    let { events, unsaved } = known
    let pages = 0
    for await (const page of rpc.pages(vault, known.read + 1, at.number)) {
      // A page ends with a block, so no transaction is in two of them.
      const more = this.#events(page.logs)
      if (more.length) events = [...events, ...more]
      if (this.#keeps && page.logs.length) unsaved = [...unsaved, ...page.logs]
      const last = page.end === at.number
      if (!last && ++pages % PAGES_KEPT) continue
      const { hash } = await rpc.block(page.end)
      if (!last) this.#known = { events, read: page.end, hash, unsaved }
      else if (hash !== at.hash) throw new ConnectionError()
    }
    return { events, unsaved, ...end }
  }

  /**
   * Keeps what was checked against the vault's summary. What is settled becomes the base, and goes to
   * the device. `rpc` has to outlive the read.
   */
  keep(read: Known, settled: Block, rpc: Rpc): void {
    this.#known = { ...read, unsaved: this.#missing(read.unsaved) }
    void this.#settle(Math.floor(settled.number / COPY_STEP) * COPY_STEP, rpc)
  }

  /** The logs that the copy lacks, if there is one. */
  #missing(logs: readonly RawLog[]): readonly RawLog[] {
    if (!this.#keeps) return []
    return this.#renew ? logs : logs.filter((log) => log.blockNumber > this.#saved)
  }

  async #settle(to: number, rpc: Rpc): Promise<void> {
    const { startBlock } = this.#options
    const [turn, known] = [this.#turn, this.#known]
    if (this.#settling || to < startBlock || to <= (this.#base?.read ?? 0)) return
    this.#settling = true
    try {
      const { hash } = await rpc.block(to)
      if (turn !== this.#turn) return
      const logs = known.unsaved.filter((log) => log.blockNumber <= to)
      await this.#save({ from: this.#renew ? startBlock : this.#saved + 1, to, hash, logs }, turn)
      if (turn !== this.#turn) return
      const events = known.events.filter((e) => e.height <= to)
      this.#base = { events, read: to, hash, unsaved: [] }
      const now = this.#known
      if (now !== this.#nothing) this.#known = { ...now, unsaved: this.#missing(now.unsaved) }
    } catch {
      // The node didn't say. The next read tries again.
    } finally {
      this.#settling = false
    }
  }

  async #save(more: MoreLogs, turn: number): Promise<void> {
    const { stored } = this.#options
    if (!stored || !this.#keeps) return
    const done = await stored.add(more, this.#renew).catch(() => false)
    // Storage that failed once isn't tried again in this visit.
    if (!done) this.#keeps = false
    else if (turn === this.#turn) {
      this.#saved = more.to
      this.#renew = false
    }
  }

  #events(logs: readonly RawLog[]): WalletEvent[] {
    const { identity, decodeLog } = this.#options
    const placed = logs.flatMap((raw) => {
      const log = decodeLog(raw)
      return log ? [{ raw, log }] : []
    })
    return walletEvents(identity, placed)
  }
}

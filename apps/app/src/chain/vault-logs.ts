// SPDX-License-Identifier: GPL-3.0-or-later
// The vault's events up to a block, from earlier reads, the copy on the device and the node. A read
// that ran out of time leaves what it got, so they may be unchecked: every read checks all of them.
import type { VaultIdentity, WalletEvent } from '@galeon/wallet-core'
import { ConnectionError } from '../vault/vault.js'
import type { VaultBinding } from './binding.js'
import { walletEvents } from './events.js'
import { type Block, MOST_PAGES, type RawLog, type Rpc } from './rpc.js'
import type { StoredLogs } from './stored-logs.js'

/** Events up to and including block `read`. */
export interface Known {
  readonly events: readonly WalletEvent[]
  readonly read: number
  /** Hash of block `read`. Missing before the first read. */
  readonly hash?: string
  /** The logs that the copy on the device doesn't have yet. */
  readonly unsaved: readonly RawLog[]
  /** It comes from the device, and no read has used it yet. */
  readonly stored?: true
}

/** Pages of logs after which a long read keeps what it has. */
const PAGES_KEPT = 8
/** Without new logs, the copy is updated once in this many blocks: some 17 minutes on Base. */
const QUIET_BLOCKS = 5_000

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
  #opening: Promise<void> | undefined
  /** Last block of the copy on the device, and whether the copy has to be made anew. */
  #saved: number
  #renew = true
  /** Changes when what was known turns out to be wrong. */
  #turn = 0
  #saving = false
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
      this.#known = { events, read, hash, unsaved: [], stored: true }
      this.#saved = read
      this.#renew = false
    } catch {
      // Logs that make no sense together. They are read again.
    }
  }

  /** What to carry on from, unless the chain dropped the block it ends at. */
  async start(rpc: Rpc, at: Block): Promise<Known> {
    const known = this.#known
    if (known.hash === undefined) return known
    if (known.read > at.number) return known.stored ? this.forget() : known
    const { hash } = known.read === at.number ? at : await rpc.block(known.read)
    return hash === known.hash ? known : this.forget()
  }

  /** Starts over. The copy on the device is made anew once a read from nothing is checked. */
  forget(): Known {
    this.#known = this.#nothing
    this.#renew = true
    this.#turn++
    return this.#nothing
  }

  /** Whether there is nothing to carry on from, so that reading it all again can't help. */
  isNothing(known: Known): boolean {
    return known === this.#nothing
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

  /** Keeps what was checked against the vault's summary, and adds what is settled to the copy. */
  keep({ events, read, hash, unsaved }: Known, settled: Block): void {
    this.#known = { events, read, hash, unsaved: this.#keeps ? this.#missing(unsaved) : [] }
    void this.#save(settled)
  }

  /** The logs that the copy lacks. */
  #missing(logs: readonly RawLog[]): readonly RawLog[] {
    return this.#renew ? logs : logs.filter((log) => log.blockNumber > this.#saved)
  }

  async #save({ number: to, hash }: Block): Promise<void> {
    const { stored, startBlock } = this.#options
    const renew = this.#renew
    const from = renew ? startBlock : this.#saved + 1
    if (!stored || !this.#keeps || this.#saving || to < from) return
    const logs = this.#known.unsaved.filter((log) => log.blockNumber <= to)
    if (!renew && !logs.length && to - from < QUIET_BLOCKS) return
    const turn = this.#turn
    this.#saving = true
    const done = await stored.add({ from, to, hash, logs }, renew).catch(() => false)
    this.#saving = false
    // Storage that failed once isn't tried again in this visit.
    if (!done) this.#keeps = false
    else if (turn === this.#turn) {
      this.#saved = to
      this.#renew = false
    }
    const { unsaved } = this.#known
    if (unsaved.length) {
      this.#known = { ...this.#known, unsaved: done ? this.#missing(unsaved) : [] }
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

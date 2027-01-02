// SPDX-License-Identifier: GPL-3.0-or-later
// A copy of the vault's public logs on the device, so that coming back reads only what is new. It
// has what any visitor reads and nothing about who is visiting. It is never needed: when storage is
// blocked, full, slow or damaged, the app reads from the node. Whatever is read from it goes through
// the checks of a node's answer, and then the whole history against the vault's summary.
import { type VaultIdentity, digest } from '@galeon/wallet-core'
import { type RawLog, hexAddress, logJson, parseLogs } from './rpc.js'

/** Logs from the vault's first block up to and including block `read`, whose hash is `hash`. */
export interface LogCopy {
  readonly logs: readonly RawLog[]
  readonly read: number
  readonly hash: string
}

/** All the logs of `from..to`, with the hash of block `to`. */
export interface MoreLogs {
  readonly from: number
  readonly to: number
  readonly hash: string
  readonly logs: readonly RawLog[]
}

export interface StoredLogs {
  /** The copy, if there is one and it is whole. */
  load(): Promise<LogCopy | undefined>
  /**
   * Adds to the copy, or puts this in its place. Says whether the copy now reaches `to`. It may only
   * get blocks that can't change any more.
   */
  add(more: MoreLogs, replace: boolean): Promise<boolean>
}

/** One database for each vault. Its name starts like this. */
const PREFIX = 'galeon-public-logs'
const STORE = 'pieces'
/** A piece with this many logs is full, and the next logs start another. */
const FULL = 200
/**
 * The copy ends at a multiple of this many blocks, and so does each piece. So it looks the same on
 * every device that got that far, and doesn't list when the app was opened before. Visitors who come
 * back also ask the node for the same blocks as others. On Base it is under three hours.
 */
export const COPY_STEP = 50_000

/**
 * The logs of some blocks in a row, as text. `sum` shows whether the piece is as it was written. Only
 * the last piece has a `hash`.
 */
interface Piece extends Omit<MoreLogs, 'logs'> {
  readonly logs: string
  readonly sum: string
}

function answerOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const finished = (work: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    work.oncomplete = () => resolve()
    work.onerror = work.onabort = () => reject(work.error)
  })

/**
 * Asks the browser not to clear this site's storage when it runs out of room, where that shows
 * nothing to the person: browsers made from Chromium decide by themselves, and others may ask.
 */
async function askToStay(): Promise<void> {
  const { storage, permissions } = navigator
  if (await storage.persisted()) return
  const allowed = async () =>
    (await permissions.query({ name: 'persistent-storage' })).state === 'granted'
  if ('userAgentData' in navigator || (await allowed())) await storage.persist()
}

export class DeviceLogs implements StoredLogs {
  readonly #name: string
  readonly #vault: bigint
  #asked = false

  constructor(
    { chain, vault }: Pick<VaultIdentity, 'chain' | 'vault'>,
    readonly startBlock: number,
    /** Longest wait for the copy. After it, storage counts as broken. */
    readonly limitMs = 8_000
  ) {
    this.#name = `${PREFIX}/${chain}/${hexAddress(vault)}`
    this.#vault = vault
  }

  async load(): Promise<LogCopy | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<undefined>((done) => {
      timer = setTimeout(() => done(undefined), this.limitMs)
    })
    const copy = this.#in('readonly', (store) => answerOf(store.getAll()))
      .then((pieces) => this.#whole(pieces as Piece[]))
      .catch(() => undefined)
    return Promise.race([copy, late]).finally(() => clearTimeout(timer))
  }

  async add(more: MoreLogs, replace: boolean): Promise<boolean> {
    try {
      const done = await this.#in('readwrite', (store) =>
        replace ? this.#replace(store, more) : this.#append(store, more)
      )
      if (done && !this.#asked) {
        this.#asked = true
        await Promise.all([this.#forgetOthers(), askToStay()]).catch(() => {})
      }
      return done
    } catch {
      return false
    }
  }

  async #replace(store: IDBObjectStore, more: MoreLogs): Promise<boolean> {
    store.clear()
    this.#put(store, more)
    return true
  }

  /**
   * Writes logs in pieces. Each ends at the first step that makes it full, so the pieces are the same
   * whether the logs came in one visit or in many.
   */
  #put(store: IDBObjectStore, { from, to, hash, logs }: MoreLogs): void {
    let start = from
    let piece: RawLog[] = []
    logs.forEach((log, i) => {
      piece.push(log)
      const end = Math.ceil(log.blockNumber / COPY_STEP) * COPY_STEP
      const more = i + 1 < logs.length && logs[i + 1].blockNumber <= end
      if (more || piece.length < FULL || end >= to) return
      store.put(this.#piece({ from: start, to: end, hash: '', logs: piece }))
      start = end + 1
      piece = []
    })
    store.put(this.#piece({ from: start, to, hash, logs: piece }))
  }

  /** Another open page may have added to the copy meanwhile, or cleared it. */
  async #append(store: IDBObjectStore, { from, to, hash, logs }: MoreLogs): Promise<boolean> {
    const last = (await answerOf(store.getAllKeys())).at(-1)
    const piece = last === undefined ? last : ((await answerOf(store.get(last))) as Piece)
    if (!piece || piece.to < from - 1) return false
    if (piece.to >= to) return true
    const before = this.#logs(piece)
    const rest = logs.filter((log) => log.blockNumber > piece.to)
    this.#put(store, { from: piece.from, to, hash, logs: [...before, ...rest] })
    return true
  }

  #sum({ from, to, hash, logs }: Omit<Piece, 'sum'>): string {
    return digest([this.#name, from, to, hash, logs])
  }

  #piece({ logs, ...blocks }: MoreLogs): Piece {
    const piece = { ...blocks, logs: JSON.stringify(logs.map(logJson)) }
    return { ...piece, sum: this.#sum(piece) }
  }

  /** The logs of a piece. Throws if it isn't as it was written. */
  #logs(piece: Piece): RawLog[] {
    const { from, to, sum } = piece
    const real = Number.isSafeInteger(from) && Number.isSafeInteger(to) && from <= to
    if (!real || sum !== this.#sum(piece)) throw new Error('damaged')
    return parseLogs(JSON.parse(piece.logs), this.#vault, piece.from, piece.to)
  }

  /** The pieces together, if none is missing. */
  #whole(pieces: readonly Piece[]): LogCopy | undefined {
    const logs: RawLog[] = []
    let next = this.startBlock
    for (const piece of pieces) {
      if (piece.from !== next) return undefined
      for (const log of this.#logs(piece)) logs.push(log)
      next = piece.to + 1
    }
    const last = pieces.at(-1)
    if (!last || !/^[0-9a-f]{64}$/.test(last.hash)) return undefined
    return { logs, read: last.to, hash: last.hash }
  }

  /** The databases of the vaults this app used before. */
  async #forgetOthers(): Promise<void> {
    for (const { name } of await indexedDB.databases()) {
      if (name?.startsWith(`${PREFIX}/`) && name !== this.#name) indexedDB.deleteDatabase(name)
    }
  }

  /** Runs `work` in one transaction: all of it is kept, or nothing. */
  async #in<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
    const opening = indexedDB.open(this.#name, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: 'from' })
    const db = await answerOf(opening)
    try {
      const transaction = db.transaction(STORE, mode)
      const end = finished(transaction)
      end.catch(() => {}) // `work` may fail first
      const result = await work(transaction.objectStore(STORE)).catch((err: unknown) => {
        transaction.abort()
        throw err
      })
      await end
      return result
    } finally {
      db.close()
    }
  }
}

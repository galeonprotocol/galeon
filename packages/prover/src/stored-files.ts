// SPDX-License-Identifier: GPL-3.0-or-later
// Circuit files kept on the device between visits, in the browser's Cache Storage. Each has the
// hash it must have as its name, and it is checked against it whenever it is read. Storage is a
// help and never needed: when it is full, blocked, slow or cleared, the prover downloads.
import { hashOf } from './hash.js'

/** The only cache of this package. Nothing but circuit files goes in it. */
export const CACHE = 'galeon-circuit-files'

/** Cache Storage names things by address. This one can't exist, so it is never taken for a real one. */
const PREFIX = 'https://circuit-files.invalid/'
const nameOf = (sha256: string) => PREFIX + sha256
const lockOf = (sha256: string) => `${CACHE}/${sha256}`

/** The browser's locks between its open pages, where it has them. */
const locks = (): LockManager | undefined => globalThis.navigator?.locks

export class StoredFiles {
  /** Set once storage doesn't answer in time, so that whoever has this doesn't wait twice. */
  private silent = false

  constructor(
    /** Longest wait for one step, except for storing, which nobody waits for. */
    private readonly limitMs = 5_000
  ) {}

  has(sha256: string): Promise<boolean> {
    return this.ask(async (cache) => !!(await cache.match(nameOf(sha256))), false)
  }

  /** The file, if it is here and whole. One that isn't what its name says is deleted. */
  async read(sha256: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const found = await this.ask(async (cache) => {
      const reply = await cache.match(nameOf(sha256))
      if (!reply) return undefined
      const bytes = await reply.arrayBuffer().catch(() => undefined)
      return { good: bytes && (await hashOf(bytes)) === sha256 ? bytes : undefined }
    }, undefined)
    if (found && !found.good) await this.ask((cache) => cache.delete(nameOf(sha256)), false)
    return found?.good && new Uint8Array(found.good)
  }

  /** Keeps a file whose hash was just checked. Says whether it can be found again. */
  keep(sha256: string, file: Blob): Promise<boolean> {
    return this.ask(
      async (cache) => {
        await cache.put(nameOf(sha256), new Response(file))
        return !!(await cache.match(nameOf(sha256)))
      },
      false,
      Infinity
    )
  }

  /**
   * Says to the other open pages that this one uses these files, until `signal`. A page of an older
   * build may not find them anywhere else, and the money in it can't move without them.
   */
  async use(hashes: Iterable<string>, signal: AbortSignal): Promise<void> {
    const over = new Promise<void>((done) => signal.addEventListener('abort', () => done()))
    const held = [...hashes].map(
      (sha256) =>
        new Promise<void>((have) => {
          const hold = () => (have(), signal.aborted ? undefined : over)
          // Without locks nothing is ever deleted, so there is nothing to wait for. Locks that a
          // browser refuses must not stop a proof either.
          const lock = (async () =>
            locks()?.request(lockOf(sha256), { mode: 'shared' }, hold) ?? have())()
          lock.catch(() => have())
        })
    )
    // Only another page that is deleting one of them right now makes this wait.
    const limit = new Promise((done) => setTimeout(done, this.limitMs))
    await Promise.race([Promise.all(held), limit])
  }

  /** Deletes the files that aren't one of these, unless another open page uses them. */
  async only(hashes: ReadonlySet<string>): Promise<void> {
    await this.ask(async (cache) => {
      const stored = (await cache.keys()).map(({ url }) => url.slice(PREFIX.length))
      const old = stored.filter((sha256) => !hashes.has(sha256))
      const free = { mode: 'exclusive', ifAvailable: true } as const
      // Another page that wants the file waits for this lock, so it can't last for ever.
      const limit = new Promise((done) => setTimeout(done, this.limitMs))
      const remove = (sha256: string) => Promise.race([cache.delete(nameOf(sha256)), limit])
      await Promise.all(
        old.map((sha256) =>
          locks()?.request(lockOf(sha256), free, (lock) => lock && remove(sha256))
        )
      )
    }, undefined)
  }

  /** Any failure of storage, or no answer in time, is the same as having nothing stored. */
  private async ask<T>(
    work: (cache: Cache) => Promise<T>,
    otherwise: T,
    limitMs = this.limitMs
  ): Promise<T> {
    if (this.silent) return otherwise
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<T>((resolve) => {
      if (limitMs === Infinity) return
      timer = setTimeout(() => {
        this.silent = true
        resolve(otherwise)
      }, limitMs)
    })
    const done = async () => {
      try {
        // Browsers may refuse even to name it, or not have it, as on a page that isn't secure.
        return await work(await globalThis.caches.open(CACHE))
      } catch {
        return otherwise
      }
    }
    try {
      return await Promise.race([done(), late])
    } finally {
      clearTimeout(timer)
    }
  }
}

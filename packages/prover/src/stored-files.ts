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

export class StoredFiles {
  /** Set once storage doesn't answer in time, so that nothing waits for it twice. */
  private silent = false

  constructor(
    /** Longest wait for one step. */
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
    return this.ask(async (cache) => {
      await cache.put(nameOf(sha256), new Response(file))
      return !!(await cache.match(nameOf(sha256)))
    }, false)
  }

  /** Deletes every file that isn't one of these, such as the ones of an older build. */
  async only(hashes: ReadonlySet<string>): Promise<void> {
    await this.ask(async (cache) => {
      const names = (await cache.keys()).map(({ url }) => url)
      const old = names.filter((url) => !hashes.has(url.slice(PREFIX.length)))
      await Promise.all(old.map((url) => cache.delete(url)))
    }, undefined)
  }

  /** Any failure of storage, or no answer in time, is the same as having nothing stored. */
  private async ask<T>(work: (cache: Cache) => Promise<T>, otherwise: T): Promise<T> {
    if (this.silent) return otherwise
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<T>((resolve) => {
      timer = setTimeout(() => {
        this.silent = true
        resolve(otherwise)
      }, this.limitMs)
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

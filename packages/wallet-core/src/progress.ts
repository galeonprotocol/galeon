// SPDX-License-Identifier: GPL-3.0-or-later
// Verified restore progress, so a restart resumes instead of starting over.
import { concatBytes, sha256Hex, uint, utf8ToBytes } from './bytes.js'
import { type VaultConfig, domain } from './config.js'
import type { WalletEvent } from './events.js'
import { type Canonical, canonical } from './transcript.js'

/** How the history was checked. Progress of one mode never resumes the other. */
export type CheckMode = 'full' | 'final-state'

export interface RestoreProgress {
  readonly mode: CheckMode
  /** Index of the last verified event. */
  readonly index: number
  /** Hash chained over every event up to `index`, to tell the same prefix on restart. */
  readonly prefix: string
  /** Digest of the replay state after `index`. */
  readonly state: string
}

/** Where progress is kept between runs. Anything that can store one record will do. */
export interface ProgressStore {
  load(): Promise<RestoreProgress | null>
  save(progress: RestoreProgress): Promise<void>
}

/** Keeps progress in memory. For tests, and for one session. */
export class MemoryProgressStore implements ProgressStore {
  #saved: RestoreProgress | null = null

  async load(): Promise<RestoreProgress | null> {
    return this.#saved && { ...this.#saved }
  }

  async save(progress: RestoreProgress): Promise<void> {
    this.#saved = { ...progress }
  }
}

/** Start of the prefix chain: binds progress to one chain, vault and version. */
export const prefixStart = (c: VaultConfig): string =>
  sha256Hex(concatBytes(utf8ToBytes('Galeon/restore-prefix'), domain(c), uint(c.version, 8)))

export const chainEvent = (prefix: string, e: WalletEvent): string =>
  sha256Hex(prefix + canonical(e as unknown as Canonical))

// SPDX-License-Identifier: GPL-3.0-or-later
// Circuit files fetched before anyone needs a proof. They go to the device's storage, where the
// worker finds them. What can't be stored stays in the page's memory until it closes, outside the
// worker, so it outlives a worker that breaks and a change of circuit.
import type { CircuitName } from '@galeon/wallet-core'
import { loadFile } from './artifacts.js'
import { type CircuitFiles, type PinnedFile, ProverError } from './protocol.js'
import { StoredFiles } from './stored-files.js'

export class Downloads {
  private readonly kept = new Map<CircuitName, Promise<CircuitFiles>>()
  private readonly stop = new AbortController()
  private using?: Promise<void>

  constructor(
    private readonly stallMs: number,
    /** Hashes of every file this build uses. Any other stored file is from an older one. */
    private readonly pinned: ReadonlySet<string>,
    private readonly storage = () => new StoredFiles()
  ) {}

  /** Fetches and checks the files, once. After a failure the next call starts again. */
  async load(circuit: CircuitName, files: CircuitFiles): Promise<void> {
    let kept = this.kept.get(circuit)
    if (!kept) {
      kept = this.fetch(files)
      this.kept.set(circuit, kept)
    }
    try {
      await kept
    } catch (err) {
      if (this.kept.get(circuit) === kept) this.kept.delete(circuit)
      throw err
    }
  }

  /**
   * Where the files are, or `undefined` if nobody asked for them. Waits for a download in progress and
   * shares its failure, because that one was already tried twice.
   */
  async find(circuit: CircuitName): Promise<CircuitFiles | undefined> {
    return this.kept.get(circuit)
  }

  /** Drops files that turned out to be unreadable. */
  forget(circuit: CircuitName, files: CircuitFiles): void {
    this.kept.delete(circuit)
    for (const { url } of [files.wasm, files.zkey]) URL.revokeObjectURL(url)
  }

  async close(): Promise<void> {
    this.stop.abort()
    for (const circuit of [...this.kept.keys()]) {
      const files = await this.find(circuit).catch(() => undefined)
      if (files) this.forget(circuit, files)
    }
  }

  /** Keeps other pages from deleting the files this one uses. */
  use(): Promise<void> {
    this.using ??= this.storage().use(this.pinned, this.stop.signal)
    return this.using
  }

  /** A stored file isn't read here, because the worker checks it when it reads it. */
  private async fetch({ wasm, zkey }: CircuitFiles): Promise<CircuitFiles> {
    await this.use()
    // A new one each time, because a storage that was slow once can be fine later.
    const stored = this.storage()
    await stored.only(this.pinned)
    const held = new Map<PinnedFile, Blob>()
    try {
      // One after the other, so that neither looks stalled while the other one moves.
      const first = await this.fetchFile(wasm, stored, held)
      const second = await this.fetchFile(zkey, stored, held)
      void this.store(stored, held)
      return { wasm: first, zkey: second }
    } catch (err) {
      for (const { url } of held.keys()) URL.revokeObjectURL(url)
      throw err
    }
  }

  private async fetchFile(
    file: PinnedFile,
    stored: StoredFiles,
    held: Map<PinnedFile, Blob>
  ): Promise<PinnedFile> {
    if (await stored.has(file.sha256)) return file
    const bytes = await loadFile(file, { stallMs: this.stallMs, signal: this.stop.signal })
    if (this.stop.signal.aborted) throw new ProverError('closed')
    const blob = new Blob([bytes])
    const kept = { url: URL.createObjectURL(blob), sha256: file.sha256 }
    held.set(kept, blob)
    return kept
  }

  /** In the background. The memory goes only once all of it is stored, or none of it does. */
  private async store(stored: StoredFiles, held: ReadonlyMap<PinnedFile, Blob>): Promise<void> {
    const files = [...held]
    const kept = await Promise.all(files.map(([{ sha256 }, blob]) => stored.keep(sha256, blob)))
    if (kept.every(Boolean)) for (const [{ url }] of files) URL.revokeObjectURL(url)
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Circuit files fetched before anyone needs a proof. They go to the device's storage, where the
// worker finds them. What can't be stored stays in the page's memory until it closes, outside the
// worker, so it outlives a worker that breaks and a change of circuit.
import type { CircuitName } from '@galeon/wallet-core'
import { loadFile } from './artifacts.js'
import { type CircuitFiles, type PinnedFile, ProverError } from './protocol.js'
import type { StoredFiles } from './stored-files.js'

export class Downloads {
  private readonly kept = new Map<CircuitName, Promise<CircuitFiles>>()
  private readonly stop = new AbortController()

  constructor(
    private readonly stallMs: number,
    private readonly stored: StoredFiles,
    /** Hashes of every file this build uses. Any other stored file is from an older one. */
    private readonly pinned: ReadonlySet<string>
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

  private async fetch({ wasm, zkey }: CircuitFiles): Promise<CircuitFiles> {
    await this.stored.only(this.pinned)
    // One after the other, so that neither looks stalled while the other one moves.
    const first = await this.fetchFile(wasm)
    return { wasm: first, zkey: await this.fetchFile(zkey) }
  }

  /**
   * A stored file isn't read here, because the worker checks it when it reads it. The answer
   * doesn't wait for storage, so a first visit takes no longer.
   */
  private async fetchFile(file: PinnedFile): Promise<PinnedFile> {
    const { sha256 } = file
    if (await this.stored.has(sha256)) return file
    const bytes = await loadFile(file, { stallMs: this.stallMs, signal: this.stop.signal })
    if (this.stop.signal.aborted) throw new ProverError('closed')
    const blob = new Blob([bytes])
    const url = URL.createObjectURL(blob)
    // The worker looks in storage first, so once it is there the memory can go.
    void this.stored.keep(sha256, blob).then((kept) => kept && URL.revokeObjectURL(url))
    return { url, sha256 }
  }
}

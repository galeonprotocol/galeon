// SPDX-License-Identifier: GPL-3.0-or-later
// Circuit files fetched before anyone needs a proof. They stay until the page closes, outside the
// worker, so they outlive a worker that breaks and a change of circuit.
import type { CircuitName } from '@galeon/wallet-core'
import { loadCircuit } from './artifacts.js'
import { type CircuitFiles, type PinnedFile, ProverError } from './protocol.js'

export class Downloads {
  private readonly kept = new Map<CircuitName, Promise<CircuitFiles>>()
  private readonly stop = new AbortController()

  constructor(private readonly stallMs: number) {}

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
   * The files kept here, or `undefined` if there are none. Waits for a download in progress and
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

  private async fetch(files: CircuitFiles): Promise<CircuitFiles> {
    const options = { stallMs: this.stallMs, signal: this.stop.signal }
    const { wasm, zkey } = await loadCircuit(files, options)
    if (this.stop.signal.aborted) throw new ProverError('closed')
    // The worker reads each file from this address, and checks the hash again.
    const keep = (bytes: Uint8Array<ArrayBuffer>, { sha256 }: PinnedFile): PinnedFile => ({
      url: URL.createObjectURL(new Blob([bytes])),
      sha256,
    })
    return { wasm: keep(wasm, files.wasm), zkey: keep(zkey, files.zkey) }
  }
}

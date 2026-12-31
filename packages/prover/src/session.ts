// SPDX-License-Identifier: GPL-3.0-or-later
// The worker's side: loads files, keeps the last key and answers one request at a time.
import { loadCircuit } from './artifacts.js'
import { type Engine, type LoadedKey, calculateWitness } from './engines.js'
import { ProverError, type ProveMessage, type ProveReply } from './protocol.js'
import { StoredFiles } from './stored-files.js'

/** Starts an engine. `arkworks` fails to start where threads are missing. */
export type StartEngine = (message: ProveMessage) => Promise<Engine>

interface Current {
  readonly id: string
  readonly wasm: Uint8Array
  readonly key: LoadedKey
}

export class ProvingSession {
  private engine?: Promise<Engine>
  // One key at a time, because a phone may not have room for two.
  private current?: Current
  /** Downloaded here, and stored once nobody waits for this worker. */
  private fresh: ReadonlyMap<string, Uint8Array<ArrayBuffer>> = new Map()

  constructor(
    private readonly start: StartEngine,
    private readonly storage = () => new StoredFiles()
  ) {}

  /** Tells while files arrive, and once they are here. */
  async answer(message: ProveMessage, tell: (news: ProveReply) => void): Promise<ProveReply> {
    try {
      const { wasm, key } = await this.load(message, tell)
      const witness = await calculateWitness(wasm, message.input)
      return { ok: true, result: await key.prove(witness) }
    } catch (err) {
      const known = err instanceof ProverError ? err : new ProverError('engine', true)
      return { ok: false, code: known.code, broken: known.broken }
    } finally {
      this.store()
    }
  }

  /** Never fails: a phone without room for the copy must not lose a finished proof. */
  private store(): void {
    const { fresh } = this
    this.fresh = new Map()
    try {
      const stored = this.storage()
      for (const [sha256, bytes] of fresh) void stored.keep(sha256, new Blob([bytes]))
    } catch {
      // The next visit downloads them again.
    }
  }

  private async load(message: ProveMessage, tell: (news: ProveReply) => void): Promise<Current> {
    const id = message.files.wasm.sha256 + message.files.zkey.sha256
    if (this.current?.id === id) {
      tell({ proving: true })
      return this.current
    }
    this.current?.key.free()
    this.current = undefined
    this.engine ??= this.start(message)
    const engine = await this.engine
    const moved = () => tell({ loading: true })
    const options = { stallMs: message.stallMs, moved }
    const { wasm, zkey, fresh } = await loadCircuit(message.files, options, this.storage())
    this.fresh = fresh
    // Reading the key is part of the proof's time, because nothing arrives meanwhile.
    tell({ proving: true })
    // Without the key's file, because the engine has its own copy and a phone may not have room. One
    // that was downloaded here goes once it is stored, after the proof.
    this.current = { id, wasm, key: await engine(zkey) }
    return this.current
  }
}

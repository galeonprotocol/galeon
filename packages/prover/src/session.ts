// SPDX-License-Identifier: GPL-3.0-or-later
// The worker's side: loads files, keeps the last key and answers one request at a time.
import { type LoadedCircuit, loadCircuit } from './artifacts.js'
import { type Engine, type LoadedKey, calculateWitness } from './engines.js'
import { ProverError, type ProveMessage, type ProveReply } from './protocol.js'

/** Starts an engine. `arkworks` fails to start where threads are missing. */
export type StartEngine = (message: ProveMessage) => Promise<Engine>

interface Current {
  readonly id: string
  readonly circuit: LoadedCircuit
  readonly key: LoadedKey
}

export class ProvingSession {
  private engine?: Promise<Engine>
  // One key at a time, because a phone may not have room for two.
  private current?: Current

  constructor(private readonly start: StartEngine) {}

  /** Calls `proving` once the files are here. */
  async answer(message: ProveMessage, proving: () => void): Promise<ProveReply> {
    try {
      const { circuit, key } = await this.load(message)
      proving()
      const witness = await calculateWitness(circuit.wasm, message.input)
      return { ok: true, result: await key.prove(witness) }
    } catch (err) {
      const known = err instanceof ProverError ? err : new ProverError('engine', true)
      return { ok: false, code: known.code, broken: known.broken }
    }
  }

  private async load(message: ProveMessage): Promise<Current> {
    const id = message.files.wasm.sha256 + message.files.zkey.sha256
    if (this.current?.id === id) return this.current
    this.current?.key.free()
    this.current = undefined
    this.engine ??= this.start(message)
    const engine = await this.engine
    const circuit = await loadCircuit(message.files)
    this.current = { id, circuit, key: await engine(circuit.zkey) }
    return this.current
  }
}

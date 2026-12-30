// SPDX-License-Identifier: GPL-3.0-or-later
// The page's side: picks the engine, talks to the worker and falls back when an engine breaks.
import type { CircuitInput, CircuitName, Prover } from '@galeon/wallet-core'
import { Downloads } from './downloads.js'
import {
  type Artifacts,
  type CircuitFiles,
  type EngineName,
  type Groth16Result,
  ProverError,
  type ProveMessage,
  type ProveReply,
} from './protocol.js'
import { StoredFiles } from './stored-files.js'

/** What this package needs from a worker. A browser `Worker` fits. */
export interface ProvingWorker {
  onmessage: ((event: MessageEvent<ProveReply>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  postMessage(message: ProveMessage): void
  terminate(): void
}

export interface ProverOptions {
  readonly artifacts: Artifacts
  /**
   * Where the app serves this package's `wasm/threads/prover.js`, with the files beside it.
   * Without it, or on a page that isn't isolated, snarkjs makes every proof.
   */
  readonly arkworksUrl?: string
  /** Threads for arkworks. Defaults to 8, or fewer on a phone with fewer cores. */
  readonly threads?: number
  /** Longest wait for a proof once its files are here. Defaults to 90 seconds. */
  readonly timeoutMs?: number
  /** Longest wait for new data while a circuit file downloads. Defaults to 30 seconds. */
  readonly stallMs?: number
  readonly createWorker?: () => ProvingWorker
}

export interface BrowserProver extends Prover {
  prove(circuit: CircuitName, input: CircuitInput): Promise<Groth16Result>
  /**
   * Downloads a circuit's files ahead of its first proof, unless they are stored on the device,
   * and stores them. A proof waits for a download in progress and fails if it does. After that, a
   * proof downloads them.
   */
  load(circuit: CircuitName): Promise<void>
  /** The engine in use. It changes to snarkjs if arkworks breaks. */
  readonly engine: EngineName
  /** Stops the worker. A proof in progress fails with `closed`. */
  close(): void
}

const STALL_MS = 30_000
// A worker also starts its engine before the files arrive, and that has a limit of its own.
const START_MS = 30_000

const defaultWorker = () =>
  new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }) as ProvingWorker

/** Threads need shared memory, which browsers give only to isolated pages. */
export const chooseEngine = (arkworksUrl?: string): EngineName =>
  arkworksUrl && globalThis.crossOriginIsolated === true ? 'arkworks' : 'snarkjs'

/** Workers resolve relative addresses against their own, so the page does it first. */
const absolute = (url: string) => new URL(url, globalThis.location?.href).href
const absoluteFiles = ({ wasm, zkey }: CircuitFiles): CircuitFiles => ({
  wasm: { ...wasm, url: absolute(wasm.url) },
  zkey: { ...zkey, url: absolute(zkey.url) },
})

export const defaultThreads = () => Math.min(8, globalThis.navigator?.hardwareConcurrency || 1)

export function createProver(options: ProverOptions): BrowserProver {
  return new WorkerProver(options)
}

class WorkerProver implements BrowserProver {
  engine: EngineName
  private worker?: ProvingWorker
  private queue: Promise<unknown> = Promise.resolve()
  private stop?: (err: ProverError) => void
  private closed = false
  private readonly stallMs: number
  private readonly downloads: Downloads

  constructor(private readonly options: ProverOptions) {
    this.engine = chooseEngine(options.arkworksUrl)
    this.stallMs = options.stallMs ?? STALL_MS
    const files = Object.values(options.artifacts).flatMap((x) => [x.wasm.sha256, x.zkey.sha256])
    this.downloads = new Downloads(this.stallMs, new StoredFiles(), new Set(files))
  }

  prove(circuit: CircuitName, input: CircuitInput): Promise<Groth16Result> {
    // One at a time: two proofs at once could run a phone out of memory.
    const result = this.queue.then(() => this.run(circuit, input))
    this.queue = result.catch(() => {})
    return result
  }

  async load(circuit: CircuitName): Promise<void> {
    if (this.closed) throw new ProverError('closed')
    await this.downloads.load(circuit, this.files(circuit))
  }

  close(): void {
    this.closed = true
    void this.downloads.close()
    this.reset(new ProverError('closed'))
  }

  private files(circuit: CircuitName): CircuitFiles {
    const files = this.options.artifacts[circuit]
    if (!files) throw new ProverError('circuit unavailable')
    return absoluteFiles(files)
  }

  private async run(circuit: CircuitName, input: CircuitInput): Promise<Groth16Result> {
    const files = this.files(circuit)
    const kept = await this.downloads.find(circuit).catch((err: unknown) => {
      throw this.closed ? new ProverError('closed') : err
    })
    if (!kept) return this.make(files, input)
    try {
      return await this.make(kept, input)
    } catch (err) {
      if (!(err instanceof ProverError) || !err.code.startsWith('artifact')) throw err
      // With their own addresses, the worker already tried to download them.
      if (kept.wasm.url === files.wasm.url && kept.zkey.url === files.zkey.url) throw err
      // The browser may drop what it kept when memory runs out.
      this.downloads.forget(circuit, kept)
      return this.make(files, input)
    }
  }

  private async make(files: CircuitFiles, input: CircuitInput): Promise<Groth16Result> {
    const { arkworksUrl } = this.options
    const message = {
      arkworksUrl: arkworksUrl && absolute(arkworksUrl),
      threads: this.options.threads ?? defaultThreads(),
      stallMs: this.stallMs,
      files,
      input,
    }
    const { engine } = this
    try {
      return await this.ask({ ...message, engine })
    } catch (err) {
      if (!(err instanceof ProverError) || !err.broken || engine === 'snarkjs') throw err
      this.engine = 'snarkjs'
      return this.ask({ ...message, engine: 'snarkjs' })
    }
  }

  private ask(message: ProveMessage): Promise<Groth16Result> {
    if (this.closed) return Promise.reject(new ProverError('closed'))
    return new Promise((resolve, reject) => {
      const timeoutMs = this.options.timeoutMs ?? 90_000
      const limit = (ms: number, err: ProverError) => setTimeout(() => this.reset(err), ms)
      const silent = () => limit(START_MS + this.stallMs, new ProverError('artifact download'))
      let timer = silent()
      const finish = () => {
        clearTimeout(timer)
        this.stop = undefined
      }
      this.stop = (err) => {
        finish()
        reject(err)
      }
      const worker = this.start()
      if (!worker) return this.reset(new ProverError('engine', true))
      worker.onerror = () => this.reset(new ProverError('engine', true))
      worker.onmessage = ({ data }) => {
        if ('loading' in data) {
          clearTimeout(timer)
          timer = silent()
        } else if ('proving' in data) {
          clearTimeout(timer)
          timer = limit(timeoutMs, new ProverError('timeout', true))
        } else if (data.ok) {
          finish()
          resolve(data.result)
        } else {
          const err = new ProverError(data.code, data.broken)
          if (data.broken) this.reset(err)
          else this.stop?.(err)
        }
      }
      try {
        worker.postMessage(message)
      } catch {
        // The browser's own error quotes the value it can't copy.
        this.stop(new ProverError('witness'))
      }
    })
  }

  private start(): ProvingWorker | undefined {
    try {
      this.worker ??= (this.options.createWorker ?? defaultWorker)()
    } catch {
      return undefined
    }
    return this.worker
  }

  /** Drops the worker with whatever state it is in, and fails the request in progress. */
  private reset(err: ProverError): void {
    this.worker?.terminate()
    this.worker = undefined
    this.stop?.(err)
  }
}

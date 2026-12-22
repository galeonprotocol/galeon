// SPDX-License-Identifier: GPL-3.0-or-later
// The page's side: picks the engine, talks to the worker and falls back when an engine breaks.
import type { CircuitInput, CircuitName, Prover } from '@galeon/wallet-core'
import {
  type Artifacts,
  type CircuitFiles,
  type EngineName,
  type Groth16Result,
  ProverError,
  type ProveMessage,
  type ProveReply,
} from './protocol.js'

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
  /** Threads for arkworks. Defaults to 4, or fewer on a phone with fewer cores. */
  readonly threads?: number
  /** Longest wait for a proof once its files are here. Defaults to 90 seconds. */
  readonly timeoutMs?: number
  readonly createWorker?: () => ProvingWorker
}

export interface BrowserProver extends Prover {
  prove(circuit: CircuitName, input: CircuitInput): Promise<Groth16Result>
  /** The engine in use. It changes to snarkjs if arkworks breaks. */
  readonly engine: EngineName
  /** Stops the worker. A proof in progress fails with `closed`. */
  close(): void
}

// A key can be tens of megabytes, so a slow connection gets time.
const DOWNLOAD_LIMIT_MS = 15 * 60_000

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

export const defaultThreads = () => Math.min(4, globalThis.navigator?.hardwareConcurrency || 1)

export function createProver(options: ProverOptions): BrowserProver {
  return new WorkerProver(options)
}

class WorkerProver implements BrowserProver {
  engine: EngineName
  private worker?: ProvingWorker
  private queue: Promise<unknown> = Promise.resolve()
  private stop?: (err: ProverError) => void
  private closed = false

  constructor(private readonly options: ProverOptions) {
    this.engine = chooseEngine(options.arkworksUrl)
  }

  prove(circuit: CircuitName, input: CircuitInput): Promise<Groth16Result> {
    // One at a time: two proofs at once could run a phone out of memory.
    const result = this.queue.then(() => this.run(circuit, input))
    this.queue = result.catch(() => {})
    return result
  }

  close(): void {
    this.closed = true
    this.reset(new ProverError('closed'))
  }

  private async run(circuit: CircuitName, input: CircuitInput): Promise<Groth16Result> {
    const files = this.options.artifacts[circuit]
    if (!files) throw new ProverError('circuit unavailable')
    const { arkworksUrl } = this.options
    const message = {
      arkworksUrl: arkworksUrl && absolute(arkworksUrl),
      threads: this.options.threads ?? defaultThreads(),
      files: absoluteFiles(files),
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
      let timer = limit(DOWNLOAD_LIMIT_MS, new ProverError('artifact download'))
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
        if ('proving' in data) {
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

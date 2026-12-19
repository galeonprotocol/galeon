// SPDX-License-Identifier: GPL-3.0-or-later
// Splits envelope opening across workers. The worker side is `answerOpen`, run by
// `open-worker-entry.ts` in a browser worker or by any adapter that relays messages.
import { ENVELOPE_INFO, type OpenJob } from './envelope.js'
import { openFirst, recipientKey } from './hpke-open.js'
import { type EnvelopeOpener, openerTest, viewingSecret } from './opener.js'
import { type X25519, loadSodiumX25519, nobleX25519 } from './x25519.js'

export type BackendName = X25519['name']

export interface OpenRequest {
  readonly id: number
  readonly backend: BackendName
  /** Raw viewing secret. Workers never keep it after answering. */
  readonly secret: Uint8Array
  readonly jobs: readonly OpenJob[]
}

export type OpenResponse =
  | { readonly id: number; readonly results: readonly (Uint8Array | null)[] }
  | { readonly id: number; readonly error: string }

const backendOf = (name: BackendName): Promise<X25519> =>
  name === 'sodium' ? loadSodiumX25519() : Promise.resolve(nobleX25519)

/** Worker side: opens the jobs of one request. Never throws; errors are returned. */
export async function answerOpen(req: OpenRequest): Promise<OpenResponse> {
  try {
    const key = recipientKey(await backendOf(req.backend), req.secret, ENVELOPE_INFO)
    return { id: req.id, results: req.jobs.map((j) => openFirst(key, j.enc, j.ct, j.aad)) }
  } catch (err) {
    return { id: req.id, error: err instanceof Error ? err.message : 'worker error' }
  } finally {
    req.secret.fill(0)
  }
}

/** The part of a Web Worker the pool uses. Adapt Node's `worker_threads` to it if needed. */
export interface OpenWorker {
  /** The pool transfers the secret's buffer, so no copy stays behind in this thread. */
  postMessage(message: OpenRequest, transfer: Transferable[]): void
  onmessage: ((event: { readonly data: OpenResponse }) => void) | null
  terminate(): void
}

export interface WorkerPoolOptions {
  /** Starts one worker, for example `() => new Worker(url, { type: 'module' })`. */
  readonly spawn: () => OpenWorker
  /** Number of workers, at least 1. */
  readonly size: number
  readonly backend: BackendName
}

export interface WorkerOpener extends EnvelopeOpener {
  /** Stops every worker. */
  close(): void
}

/**
 * Opens envelopes on a pool of workers, splitting each batch into contiguous parts. Its
 * `check` sends a test open to every worker, since a small batch reaches only the first.
 */
export function workerOpener(options: WorkerPoolOptions): WorkerOpener {
  const size = Math.max(1, Math.floor(options.size))
  const pool = Array.from({ length: size }, () => channel(options.spawn()))
  let next = 0
  return {
    async openAll(view, jobs) {
      const secret = await viewingSecret(view)
      try {
        const per = Math.ceil(jobs.length / size) || 1
        const parts = pool.map((w, i) => {
          const slice = jobs.slice(i * per, (i + 1) * per)
          if (!slice.length) return Promise.resolve([])
          const req = { id: next++, backend: options.backend, secret: secret.slice(), jobs: slice }
          return w.ask(req)
        })
        return (await Promise.all(parts)).flat()
      } finally {
        secret.fill(0)
      }
    },
    async check(view) {
      const test = await openerTest(view)
      const secret = await viewingSecret(view)
      try {
        const ask = (w: (typeof pool)[number]) =>
          w.ask({ id: next++, backend: options.backend, secret: secret.slice(), jobs: test.jobs })
        for (const out of await Promise.all(pool.map(ask))) test.verify(out)
      } finally {
        secret.fill(0)
      }
    },
    close: () => pool.forEach((w) => w.worker.terminate()),
  }
}

type Results = readonly (Uint8Array | null)[]

function channel(worker: OpenWorker) {
  const waiting = new Map<number, { ok: (r: Results) => void; fail: (e: Error) => void }>()
  worker.onmessage = ({ data }) => {
    const w = waiting.get(data.id)
    if (!w) return
    waiting.delete(data.id)
    if ('error' in data) w.fail(new Error(data.error))
    else w.ok(data.results)
  }
  const ask = (req: OpenRequest) =>
    new Promise<Results>((ok, fail) => {
      waiting.set(req.id, { ok, fail })
      worker.postMessage(req, [req.secret.buffer])
    })
  return { worker, ask }
}

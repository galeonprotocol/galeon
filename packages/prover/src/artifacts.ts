// SPDX-License-Identifier: GPL-3.0-or-later
import { type CircuitFiles, type PinnedFile, ProverError } from './protocol.js'

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('')

/** How to download. What counts is that data keeps coming, not how long it takes. */
export interface Download {
  /** Longest wait without new data. */
  readonly stallMs: number
  readonly signal?: AbortSignal
  /** Called whenever something arrives, and when a file is tried again. */
  moved?(): void
}

async function attempt(url: string, { stallMs, signal, moved }: Download): Promise<ArrayBuffer> {
  const stop = new AbortController()
  const abort = () => stop.abort()
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort)
  let timer: ReturnType<typeof setTimeout> | undefined
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(abort, stallMs)
    moved?.()
  }
  try {
    alive()
    const reply = await fetch(url, { signal: stop.signal })
    if (!reply.ok) throw new Error(String(reply.status))
    const watch = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        alive()
        out.enqueue(chunk)
      },
    })
    return await new Response(reply.body?.pipeThrough(watch)).arrayBuffer()
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

/** Downloads a file and checks its hash. A download that fails is tried once more. */
export async function loadFile(
  file: PinnedFile,
  options: Download
): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await attempt(file.url, options)
    .catch(() => attempt(file.url, options))
    .catch(() => {
      throw new ProverError('artifact download')
    })
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== file.sha256) {
    throw new ProverError('artifact hash')
  }
  return new Uint8Array(bytes)
}

export interface LoadedCircuit {
  readonly wasm: Uint8Array<ArrayBuffer>
  readonly zkey: Uint8Array<ArrayBuffer>
}

/** One file after the other, so that neither looks stalled while the other one moves. */
export async function loadCircuit(files: CircuitFiles, options: Download): Promise<LoadedCircuit> {
  const wasm = await loadFile(files.wasm, options)
  return { wasm, zkey: await loadFile(files.zkey, options) }
}

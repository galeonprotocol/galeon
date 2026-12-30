// SPDX-License-Identifier: GPL-3.0-or-later
import { hashOf } from './hash.js'
import { type CircuitFiles, type PinnedFile, ProverError } from './protocol.js'
import type { StoredFiles } from './stored-files.js'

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
  if ((await hashOf(bytes)) !== file.sha256) {
    throw new ProverError('artifact hash')
  }
  return new Uint8Array(bytes)
}

export interface LoadedCircuit {
  readonly wasm: Uint8Array<ArrayBuffer>
  readonly zkey: Uint8Array<ArrayBuffer>
}

/** From the device if it is there, or downloaded and stored. */
async function findFile(file: PinnedFile, options: Download, stored: StoredFiles) {
  const kept = await stored.read(file.sha256)
  if (kept) return kept
  const bytes = await loadFile(file, options)
  // The page stores what it holds itself, and gives it another address.
  if (!file.url.startsWith('blob:')) await stored.keep(file.sha256, new Blob([bytes]))
  return bytes
}

/** One file after the other, so that neither looks stalled while the other one moves. */
export async function loadCircuit(
  files: CircuitFiles,
  options: Download,
  stored: StoredFiles
): Promise<LoadedCircuit> {
  const wasm = await findFile(files.wasm, options, stored)
  return { wasm, zkey: await findFile(files.zkey, options, stored) }
}

// SPDX-License-Identifier: GPL-3.0-or-later
import { type CircuitFiles, type PinnedFile, ProverError } from './protocol.js'

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('')

export async function loadFile(
  file: PinnedFile,
  signal?: AbortSignal
): Promise<Uint8Array<ArrayBuffer>> {
  let bytes: ArrayBuffer
  try {
    const reply = await fetch(file.url, { signal })
    if (!reply.ok) throw new Error(String(reply.status))
    bytes = await reply.arrayBuffer()
  } catch {
    throw new ProverError('artifact download')
  }
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== file.sha256) {
    throw new ProverError('artifact hash')
  }
  return new Uint8Array(bytes)
}

export interface LoadedCircuit {
  readonly wasm: Uint8Array<ArrayBuffer>
  readonly zkey: Uint8Array<ArrayBuffer>
}

export async function loadCircuit(
  files: CircuitFiles,
  signal?: AbortSignal
): Promise<LoadedCircuit> {
  const [wasm, zkey] = await Promise.all([
    loadFile(files.wasm, signal),
    loadFile(files.zkey, signal),
  ])
  return { wasm, zkey }
}

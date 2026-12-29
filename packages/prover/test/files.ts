// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { RustModule } from '../src/engines.js'

export const read = (path: string) => new Uint8Array(readFileSync(new URL(path, import.meta.url)))
export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export const steps = {
  wasm: read('circuit/steps.wasm'),
  zkey: read('circuit/.work/steps.zkey'),
  input: { secret: 123456789n, amount: 1000n, context: 42n },
}

// Built by build:wasm, so the type checker can't see it.
const built = new URL('../wasm/single/prover.js', import.meta.url).href
export const rust = (await import(built)) as RustModule & {
  initSync(options: { module: Uint8Array }): void
}
/** A second, smaller circuit whose input has lists. */
export const sums = {
  wasm: read('circuit/sums.wasm'),
  zkey: read('circuit/.work/sums.zkey'),
  input: {
    list: [1n, 2n, 3n],
    table: [
      [4n, 5n],
      [6n, 7n],
    ],
  },
  publicSignals: [6n * 22n],
}

rust.initSync({ module: read('../wasm/single/prover_bg.wasm') })

/** Copies bytes with one of them changed. */
export function changed(bytes: Uint8Array, at: number): Uint8Array {
  const out = bytes.slice()
  out[at] ^= 1
  return out
}

/** Sends a file however it likes. `turn` counts the requests for it, from 1. */
export type Send = (res: ServerResponse, file: Uint8Array, turn: number) => void

/** Serves files by name and counts requests. */
export async function serve(
  files: Record<string, Uint8Array>,
  send: Send = (res, file) => void res.end(file)
) {
  const seen: string[] = []
  const server = createServer((req, res) => {
    const name = (req.url ?? '').slice(1)
    seen.push(name)
    const turn = seen.filter((x) => x === name).length
    if (files[name]) send(res, files[name], turn)
    else res.writeHead(404).end()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  return { base, seen, close: () => server.close().closeAllConnections() }
}

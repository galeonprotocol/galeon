// SPDX-License-Identifier: GPL-3.0-or-later
// A download is judged by whether data keeps coming, never by how long it takes.
import { afterEach, describe, expect, it } from 'vitest'
import { createProver } from '../src/index.js'
import { type Send, serve, sha256, steps } from './files.js'
import { ProvingSession } from '../src/session.js'
import { snarkjs } from '../src/engines.js'
import { local } from './local-worker.js'

const STALL_MS = 300
const files = { 'steps.wasm': steps.wasm, 'steps.zkey': steps.zkey }
let web: Awaited<ReturnType<typeof serve>> | undefined
afterEach(() => web?.close())

/** Half the file, and then nothing. */
const half: Send = (res, file) => void res.write(file.slice(0, file.length / 2))
/** A piece every so often. The whole file takes several times longer than a stall may. */
const drip: Send = (res, file) => {
  const pieces = 10
  const size = Math.ceil(file.length / pieces)
  let at = 0
  const timer = setInterval(() => {
    res.write(file.slice(at, (at += size)))
    if (at < file.length) return
    clearInterval(timer)
    res.end()
  }, STALL_MS / 3)
}
const stallsUntil =
  (good: number): Send =>
  (res, file, turn) =>
    turn < good ? half(res, file, turn) : void res.end(file)

async function slow(send: Send) {
  web = await serve(files, send)
  const pin = (name: keyof typeof files) => ({ url: web!.base + name, sha256: sha256(files[name]) })
  const deposit = { wasm: pin('steps.wasm'), zkey: pin('steps.zkey') }
  const prover = createProver({ artifacts: { deposit }, stallMs: STALL_MS, ...local() })
  return { prover, seen: web.seen }
}
const early = (prover: Awaited<ReturnType<typeof slow>>['prover']) => prover.load('deposit')
const own = (prover: Awaited<ReturnType<typeof slow>>['prover']) =>
  prover.prove('deposit', steps.input)

describe.each([
  ['an early download', early],
  ["a proof's own download", own],
])('%s', (_, run) => {
  it('finishes on a slow connection that keeps moving', async () => {
    const { prover, seen } = await slow(drip)
    const start = performance.now()
    await run(prover)
    expect(performance.now() - start).toBeGreaterThan(3 * STALL_MS)
    expect(seen).toEqual(['steps.wasm', 'steps.zkey'])
  })

  it('tries again once when data stops coming', async () => {
    const { prover, seen } = await slow(stallsUntil(2))
    await run(prover)
    expect(seen).toEqual(['steps.wasm', 'steps.wasm', 'steps.zkey', 'steps.zkey'])
  })

  it('gives up when data stops coming twice, also before the first byte', async () => {
    const { prover, seen } = await slow((res, file, turn) => turn > 1 && half(res, file, turn))
    const start = performance.now()
    await expect(run(prover)).rejects.toThrow('artifact download')
    expect(performance.now() - start).toBeLessThan(4 * STALL_MS)
    expect(seen).toEqual(['steps.wasm', 'steps.wasm'])
  })
})

describe('the worker', () => {
  it('says that files are arriving, and that they are here before it reads the key', async () => {
    web = await serve(files, drip)
    const pin = (name: keyof typeof files) => ({
      url: web!.base + name,
      sha256: sha256(files[name]),
    })
    const news: string[] = []
    const session = new ProvingSession(async () => (zkey) => {
      news.push('key')
      return snarkjs(zkey)
    })
    const message = {
      engine: 'snarkjs',
      threads: 1,
      stallMs: STALL_MS,
      files: { wasm: pin('steps.wasm'), zkey: pin('steps.zkey') },
      input: steps.input,
    } as const
    const tell = (x: object) => void news.push(Object.keys(x)[0])
    expect(await session.answer(message, tell)).toMatchObject({ ok: true })
    expect(news.filter((x) => x === 'loading').length).toBeGreaterThan(10)
    expect(news.slice(-3)).toEqual(['loading', 'proving', 'key'])
    // The key is still here, so nothing is downloaded or read again.
    news.length = 0
    expect(await session.answer(message, tell)).toMatchObject({ ok: true })
    expect(news).toEqual(['proving'])
  })
})

describe('a proof that waits for an early download', () => {
  it('ends with it when it stalls, and the next proof downloads the files', async () => {
    const { prover, seen } = await slow(stallsUntil(3))
    const loading = expect(early(prover)).rejects.toThrow('artifact download')
    const start = performance.now()
    await expect(own(prover)).rejects.toThrow('artifact download')
    expect(performance.now() - start).toBeLessThan(4 * STALL_MS)
    expect(seen).toHaveLength(2)
    await loading
    // The third request for each file is good. The second file stalls twice, and then once more.
    await expect(own(prover)).rejects.toThrow('artifact download')
    await expect(own(prover)).resolves.toHaveProperty('proof')
  })
})

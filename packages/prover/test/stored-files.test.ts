// SPDX-License-Identifier: GPL-3.0-or-later
// Circuit files that stay on the device between visits, and a storage that can't be relied on.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { snarkjs } from '../src/engines.js'
import { createProver } from '../src/index.js'
import { ProvingSession } from '../src/session.js'
import { StoredFiles } from '../src/stored-files.js'
import { CacheDouble } from './cache-double.js'
import { changed, serve, sha256, steps, sums } from './files.js'
import { local } from './local-worker.js'

const web = await serve({
  'steps.wasm': steps.wasm,
  'steps.zkey': steps.zkey,
  'sums.wasm': sums.wasm,
  'sums.zkey': sums.zkey,
  'changed.zkey': changed(steps.zkey, 500),
})
afterAll(web.close)

const pin = (name: string, bytes: Uint8Array) => ({ url: web.base + name, sha256: sha256(bytes) })
const deposit = { wasm: pin('steps.wasm', steps.wasm), zkey: pin('steps.zkey', steps.zkey) }
const ragequit = { wasm: pin('sums.wasm', sums.wasm), zkey: pin('sums.zkey', sums.zkey) }
const names = (...pins: { sha256: string }[]) =>
  pins.map((x) => 'https://circuit-files.invalid/' + x.sha256).sort()

let device: CacheDouble
beforeEach(() => {
  device = new CacheDouble()
  vi.stubGlobal('caches', device.storage)
  web.seen.length = 0
})
afterEach(() => vi.unstubAllGlobals())

/** A page opened anew: nothing is left in memory from the one before. */
const visit = (artifacts = { deposit }) => createProver({ artifacts, ...local() })
const stored = () => [...device.entries.keys()].sort()
const everything = () =>
  vi.waitFor(() => expect(stored()).toEqual(names(...Object.values(deposit))))
const proves = (prover: ReturnType<typeof visit>) =>
  expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')

describe('a second visit', () => {
  it.each([
    ['an early download', async (prover: ReturnType<typeof visit>) => prover.load('deposit')],
    ["a proof's own download", proves],
  ])('downloads nothing after %s', async (_, first) => {
    await first(visit())
    await everything()
    expect(web.seen).toEqual(['steps.wasm', 'steps.zkey'])
    const prover = visit()
    await prover.load('deposit')
    await proves(prover)
    await proves(visit())
    expect(web.seen).toHaveLength(2)
  })

  it('finds the public files and nothing else', async () => {
    const prover = visit()
    await prover.load('deposit')
    await proves(prover)
    await everything()
    // Every name is the hash of a published file, and so is what it holds.
    for (const [name, bytes] of device.entries) expect(name.endsWith(sha256(bytes))).toBe(true)
  })

  it.each([
    ['changed', (bytes: Uint8Array) => changed(bytes, 500)],
    ['incomplete', (bytes: Uint8Array) => bytes.slice(0, -1)],
  ])('deletes a %s file and downloads that one again', async (_, damage) => {
    await proves(visit())
    const [name] = names(deposit.zkey)
    device.entries.set(name, damage(steps.zkey))
    web.seen.length = 0
    const prover = visit()
    await prover.load('deposit')
    await proves(prover)
    expect(device.calls).toContain('delete')
    expect(web.seen).toEqual(['steps.zkey'])
    expect(sha256(device.entries.get(name)!)).toBe(deposit.zkey.sha256)
  })

  it('removes the files that this build no longer uses', async () => {
    await proves(visit())
    const next = createProver({ artifacts: { ragequit }, ...local() })
    await next.load('ragequit')
    await vi.waitFor(() => expect(stored()).toEqual(names(...Object.values(ragequit))))
  })
})

describe('what is stored', () => {
  it('is never a file with another hash', async () => {
    const zkey = { ...deposit.zkey, url: web.base + 'changed.zkey' }
    const prover = visit({ deposit: { ...deposit, zkey } })
    await expect(prover.load('deposit')).rejects.toThrow('artifact hash')
    await expect(prover.prove('deposit', steps.input)).rejects.toThrow('artifact hash')
    expect(stored()).toEqual(names(deposit.wasm))
  })

  it('leaves the memory of the page, and what is not stored stays there', async () => {
    const free = vi.spyOn(URL, 'revokeObjectURL')
    await visit().load('deposit')
    await vi.waitFor(() => expect(free).toHaveBeenCalledTimes(2))
    free.mockClear()
    device.entries.clear()
    device.trouble.put = 'fails'
    const prover = visit()
    await prover.load('deposit')
    await proves(prover)
    expect(free).not.toHaveBeenCalled()
    free.mockRestore()
  })
})

describe('without a storage to rely on', () => {
  const works = async () => {
    for (const seen of [2, 4]) {
      const prover = visit()
      await prover.load('deposit')
      await proves(prover)
      await proves(prover)
      expect(web.seen).toHaveLength(seen) // one download for each visit, as without storage
    }
  }

  it.each(['open', 'match', 'put', 'keys'] as const)('works when %s fails', async (step) => {
    device.trouble[step] = 'fails'
    if (step === 'keys') device.trouble.put = 'fails'
    await works()
  })

  it('works where the browser has none, or refuses to name it', async () => {
    vi.stubGlobal('caches', undefined)
    await works()
    web.seen.length = 0
    const refuse = () => {
      throw new DOMException('no', 'SecurityError')
    }
    Object.defineProperty(globalThis, 'caches', { get: refuse, configurable: true })
    await works()
  })

  it('works when it is cleared after the early download', async () => {
    const free = vi.spyOn(URL, 'revokeObjectURL')
    const prover = visit()
    await prover.load('deposit')
    await vi.waitFor(() => expect(free).toHaveBeenCalledTimes(2))
    device.entries.clear()
    await proves(prover)
    expect(web.seen).toHaveLength(4)
    await everything()
    free.mockRestore()
  })

  it('tries a download twice and no more when it is cleared and there is no connection', async () => {
    await proves(visit())
    const prover = visit()
    await prover.load('deposit')
    device.entries.clear()
    const offline = vi.fn(() => Promise.reject(new TypeError('offline')))
    vi.stubGlobal('fetch', offline)
    await expect(prover.prove('deposit', steps.input)).rejects.toThrow('artifact download')
    expect(offline).toHaveBeenCalledTimes(2)
  })

  it.each(['open', 'match', 'put', 'delete', 'keys'] as const)(
    'waits for it once when %s never answers',
    async (step) => {
      device.trouble[step] = 'hangs'
      const files = new StoredFiles(20)
      const [name] = names(deposit.zkey)
      if (step === 'delete') device.entries.set(name, new Uint8Array(3))
      await files.only(new Set(['another']))
      await files.read(deposit.zkey.sha256)
      expect(await files.keep(deposit.zkey.sha256, new Blob([steps.zkey]))).toBe(false)
      const { length } = device.calls
      expect(await files.has(deposit.zkey.sha256)).toBe(false)
      expect(device.calls).toHaveLength(length)
      // The worker still proves, with files from the network.
      const session = new ProvingSession(async () => snarkjs, new StoredFiles(20))
      const message = { engine: 'snarkjs', threads: 1, stallMs: 1000, files: deposit } as const
      const reply = await session.answer({ ...message, input: steps.input }, () => {})
      expect(reply).toMatchObject({ ok: true })
    }
  )
})

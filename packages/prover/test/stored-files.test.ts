// SPDX-License-Identifier: GPL-3.0-or-later
// Circuit files that stay on the device between visits, and a storage that can't be relied on.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { snarkjs } from '../src/engines.js'
import { type Artifacts, type BrowserProver, createProver } from '../src/index.js'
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
afterEach(() => {
  closeAll()
  vi.unstubAllGlobals()
})

/** A page opened anew: nothing is left in memory from the one before. */
function visit(artifacts: Artifacts = { deposit }) {
  const prover = createProver({ artifacts, ...local() })
  open.push(prover)
  return prover
}
const open: BrowserProver[] = []
const closeAll = () => open.splice(0).forEach((prover) => prover.close())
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
    await everything()
    const [name] = names(deposit.zkey)
    device.entries.set(name, damage(steps.zkey))
    web.seen.length = 0
    const prover = visit()
    await prover.load('deposit')
    await proves(prover)
    expect(device.calls).toContain('delete')
    expect(web.seen).toEqual(['steps.zkey'])
    await vi.waitFor(() => expect(sha256(device.entries.get(name)!)).toBe(deposit.zkey.sha256))
  })

  it('removes the files that this build no longer uses', async () => {
    await proves(visit())
    await everything()
    closeAll()
    await visit({ ragequit }).load('ragequit')
    await vi.waitFor(() => expect(stored()).toEqual(names(...Object.values(ragequit))))
  })
})

describe('what is stored', () => {
  it('is never a file with another hash', async () => {
    const zkey = { ...deposit.zkey, url: web.base + 'changed.zkey' }
    const prover = visit({ deposit: { ...deposit, zkey } })
    await expect(prover.load('deposit')).rejects.toThrow('artifact hash')
    await expect(prover.prove('deposit', steps.input)).rejects.toThrow('artifact hash')
    await new Promise((done) => setTimeout(done, 50))
    expect(stored()).toEqual([])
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
    await everything()
    const prover = visit()
    await prover.load('deposit')
    device.entries.clear()
    const offline = vi.fn(() => Promise.reject(new TypeError('offline')))
    vi.stubGlobal('fetch', offline)
    await expect(prover.prove('deposit', steps.input)).rejects.toThrow('artifact download')
    expect(offline).toHaveBeenCalledTimes(2)
  })

  it.each(['open', 'match', 'delete', 'keys'] as const)(
    'waits for it once when %s never answers',
    async (step) => {
      device.trouble[step] = 'hangs'
      const files = new StoredFiles(20)
      const [name] = names(deposit.zkey)
      if (step === 'delete') device.entries.set(name, new Uint8Array(3))
      await files.only(new Set(['another']))
      await files.read(deposit.zkey.sha256)
      const { length } = device.calls
      expect(await files.has(deposit.zkey.sha256)).toBe(false)
      expect(await files.keep(deposit.zkey.sha256, new Blob([steps.zkey]))).toBe(false)
      expect(device.calls).toHaveLength(length)
      expect(await answer(new ProvingSession(async () => snarkjs, storage))).toMatchObject(good)
    }
  )

  it('says which files it uses without waiting for storage', async () => {
    device.trouble.open = 'hangs'
    const page = new AbortController()
    const start = performance.now()
    await new StoredFiles(2_000).use([deposit.zkey.sha256], page.signal)
    expect(performance.now() - start).toBeLessThan(1_000)
    page.abort()
  })

  it('keeps a finished proof when there is no room to store its files', async () => {
    vi.stubGlobal(
      'Blob',
      class {
        constructor() {
          throw new RangeError('no room')
        }
      }
    )
    const session = new ProvingSession(async () => snarkjs, storage)
    expect(await answer(session)).toMatchObject(good)
    expect(await answer(session)).toMatchObject(good)
    expect(stored()).toEqual([])
  })

  it('looks again for the next proof after one time without an answer', async () => {
    for (const [name, file] of [
      [names(deposit.wasm)[0], steps.wasm],
      [names(deposit.zkey)[0], steps.zkey],
    ] as const)
      device.entries.set(name, file)
    device.trouble.match = 'hangs'
    const session = new ProvingSession(async () => snarkjs, storage)
    expect(await answer(session)).toMatchObject(good)
    expect(web.seen).toHaveLength(2)
    delete device.trouble.match
    const later = new ProvingSession(async () => snarkjs, storage)
    expect(await answer(later)).toMatchObject(good)
    expect(web.seen).toHaveLength(2)
  })
})

/** Less patient, so that the tests don't take long. */
const storage = () => new StoredFiles(20)
const good = { ok: true }
const answer = (session: ProvingSession) =>
  session.answer(
    { engine: 'snarkjs', threads: 1, stallMs: 1000, files: deposit, input: steps.input },
    () => {}
  )

describe('storing', () => {
  it.each([
    ['an early download', async (prover: ReturnType<typeof visit>) => prover.load('deposit')],
    ["a proof's own download", async () => {}],
  ])('never holds up a proof after %s', async (_, first) => {
    device.trouble.put = 'hangs'
    const prover = visit()
    const start = performance.now()
    await first(prover)
    await proves(prover)
    expect(performance.now() - start).toBeLessThan(4_000) // storage may take 5 seconds
    await vi.waitFor(() => expect(device.calls).toContain('put'))
    // While the page stores a file it still has it, so the worker doesn't ask storage for it.
    if (_ === 'an early download') expect(device.calls.lastIndexOf('match')).toBeLessThan(8)
  })

  it('lets go of the first file when the second one fails', async () => {
    const [make, free] = [vi.spyOn(URL, 'createObjectURL'), vi.spyOn(URL, 'revokeObjectURL')]
    const zkey = { ...deposit.zkey, url: web.base + 'missing' }
    await expect(visit({ deposit: { ...deposit, zkey } }).load('deposit')).rejects.toThrow()
    expect(make).toHaveBeenCalledTimes(1)
    expect(free).toHaveBeenCalledWith(make.mock.results[0].value)
    make.mockRestore()
    free.mockRestore()
  })

  it('keeps both files in memory when only one fits', async () => {
    const free = vi.spyOn(URL, 'revokeObjectURL')
    const put = vi.spyOn(StoredFiles.prototype, 'keep')
    put.mockImplementation(async (sha256) => sha256 === deposit.wasm.sha256)
    const prover = visit()
    await prover.load('deposit')
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    await proves(prover)
    expect(free).not.toHaveBeenCalled()
    expect(web.seen).toHaveLength(2)
    put.mockRestore()
    free.mockRestore()
  })
})

describe('an open page of an older build', () => {
  /** The host no longer has the files of the older build. */
  const newBuild = async () => {
    await visit({ ragequit }).load('ragequit')
    const files = names(...Object.values(ragequit))
    await vi.waitFor(() => expect(stored()).toEqual(expect.arrayContaining(files)))
  }

  it('can still prove after another page opened a new one', async () => {
    const free = vi.spyOn(URL, 'revokeObjectURL')
    const old = visit()
    await old.load('deposit')
    await vi.waitFor(() => expect(free).toHaveBeenCalledTimes(2)) // nothing left in memory
    free.mockRestore()
    await newBuild()
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('not found')))
    await proves(old)
    vi.unstubAllGlobals()
    vi.stubGlobal('caches', device.storage)
    // Its files go with the first visit after it closes.
    old.close()
    await vi.waitFor(async () => {
      await newBuild()
      expect(stored()).toEqual(names(...Object.values(ragequit)))
    })
  })

  it('says which files it uses when it proves without an early download', async () => {
    await proves(visit())
    const { held = [] } = await navigator.locks.query()
    const used = held.map(({ name = '' }) => name.split('/')[1]).sort()
    expect(used).toEqual([deposit.wasm.sha256, deposit.zkey.sha256].sort())
  })

  it('proves where the browser refuses locks', async () => {
    const request = () => {
      throw new DOMException('no', 'SecurityError')
    }
    vi.stubGlobal('navigator', { locks: { request } })
    await proves(visit())
  })

  it('loses nothing where the browser has no locks', async () => {
    vi.stubGlobal('navigator', {})
    await proves(visit())
    await everything()
    await newBuild()
    expect(stored()).toEqual(expect.arrayContaining(names(...Object.values(deposit))))
  })
})

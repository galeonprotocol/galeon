// SPDX-License-Identifier: GPL-3.0-or-later
import { proveRequest } from '@galeon/wallet-core'
import { groth16, zKey } from 'snarkjs'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { arkworks, snarkjs } from '../src/engines.js'
import { type Artifacts, type ProvingWorker, createProver } from '../src/index.js'
import type { EngineName, ProveMessage, ProveReply } from '../src/protocol.js'
import { defaultThreads } from '../src/prover.js'
import { ProvingSession } from '../src/session.js'
import { changed, rust, serve, sha256, steps, sums } from './files.js'

const files = {
  'steps.wasm': steps.wasm,
  'steps.zkey': steps.zkey,
  'sums.wasm': sums.wasm,
  'sums.zkey': sums.zkey,
  'changed.zkey': changed(steps.zkey, steps.zkey.length - 40),
  'changed.wasm': changed(steps.wasm, steps.wasm.length - 1),
}
let web: Awaited<ReturnType<typeof serve>>
let artifacts: Artifacts
const pin = (name: keyof typeof files) => ({
  url: web.base + name,
  sha256: sha256(files[name === 'changed.zkey' ? 'steps.zkey' : name]),
})

beforeAll(async () => {
  web = await serve(files)
  const wasm = pin('steps.wasm')
  artifacts = {
    deposit: { wasm, zkey: pin('steps.zkey') },
    ragequit: { wasm, zkey: pin('changed.zkey') },
    transact_1x1: { wasm, zkey: { ...pin('steps.zkey'), url: web.base + 'missing' } },
  }
})
afterAll(() => web.close())
afterEach(() => void vi.unstubAllGlobals())

const engines = { arkworks: arkworks(rust), snarkjs }
type Answer = (message: ProveMessage) => Promise<ProveReply | undefined>

/** A worker on this thread that runs the real session. `intercept` can act before it. */
function local(intercept?: Answer) {
  const used: EngineName[] = []
  const stopped: ProvingWorker[] = []
  const workers: ProvingWorker[] = []
  const createWorker = () => {
    const session = new ProvingSession(async ({ engine }) => engines[engine])
    let live = true
    const worker: ProvingWorker = {
      onmessage: null,
      onerror: null,
      terminate: () => {
        live = false
        stopped.push(worker)
      },
      postMessage: (message) => {
        used.push(message.engine)
        void (async () => {
          const data =
            (await intercept?.(message)) ??
            (await session.answer(message, () => {
              if (live) worker.onmessage?.({ data: { proving: true } } as MessageEvent<ProveReply>)
            }))
          if (live) worker.onmessage?.({ data } as MessageEvent<ProveReply>)
        })()
      },
    }
    workers.push(worker)
    return worker
  }
  return { createWorker, used, workers, stopped }
}
const arkworksUrl = 'https://wallet.example/prover.js'
const isolated = () => vi.stubGlobal('crossOriginIsolated', true)

describe('createProver', () => {
  it('uses arkworks on an isolated page and snarkjs elsewhere', async () => {
    const vkey = await zKey.exportVerificationKey(steps.zkey)
    const outside = createProver({ artifacts, arkworksUrl, ...local() })
    isolated()
    const inside = createProver({ artifacts, arkworksUrl, ...local() })
    const without = createProver({ artifacts, ...local() })
    expect([inside.engine, outside.engine, without.engine]).toEqual([
      'arkworks',
      'snarkjs',
      'snarkjs',
    ])
    for (const [prover, engine] of [
      [inside, 'arkworks'],
      [outside, 'snarkjs'],
    ] as const) {
      const { proof, publicSignals } = await prover.prove('deposit', steps.input)
      expect(await groth16.verify(vkey, publicSignals, proof)).toBe(true)
      expect(prover.engine).toBe(engine)
    }
  })

  it('downloads a circuit once and answers in order', async () => {
    const prover = createProver({ artifacts, ...local() })
    const before = web.seen.length
    const contexts = [1n, 2n, 3n]
    const all = await Promise.all(
      contexts.map((context) => prover.prove('deposit', { ...steps.input, context }))
    )
    expect(all.map((x) => x.publicSignals[1])).toEqual(['1', '2', '3'])
    expect(web.seen.length - before).toBe(2)
  })

  it('refuses files that are missing, changed or not listed', async () => {
    const prover = createProver({ artifacts: { ...artifacts }, ...local() })
    await expect(prover.prove('ragequit', steps.input)).rejects.toThrow('artifact hash')
    await expect(prover.prove('transact_1x1', steps.input)).rejects.toThrow('artifact download')
    const empty = createProver({ artifacts: {}, ...local() })
    await expect(empty.prove('deposit', steps.input)).rejects.toThrow('circuit unavailable')
  })

  it('refuses a changed witness generator, which could leak what it is given', async () => {
    const wasm = { ...pin('steps.wasm'), url: pin('changed.wasm').url }
    const deposit = { wasm, zkey: pin('steps.zkey') }
    const prover = createProver({ artifacts: { deposit }, ...local() })
    await expect(prover.prove('deposit', steps.input)).rejects.toThrow('artifact hash')
  })

  it('changes circuit, frees the last key and proves wallet requests with lists', async () => {
    isolated()
    const free = vi.spyOn(rust.Prover.prototype, 'free')
    const two = { ...artifacts, ragequit: { wasm: pin('sums.wasm'), zkey: pin('sums.zkey') } }
    const prover = createProver({ artifacts: two, arkworksUrl, ...local() })
    const request = { circuit: 'ragequit', ...sums } as const
    await prover.prove('deposit', steps.input)
    expect(free).not.toHaveBeenCalled()
    await expect(proveRequest(prover, request)).resolves.toHaveProperty('proof')
    expect(free).toHaveBeenCalledTimes(1)
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
    const wrong = { ...request, publicSignals: [1n] }
    await expect(proveRequest(prover, wrong)).rejects.toThrow('public signals')
    expect(prover.engine).toBe('arkworks')
    free.mockRestore()
  })

  it('refuses input the worker cannot receive, without quoting it', async () => {
    const setup = local()
    const createWorker = () => {
      const worker = setup.createWorker()
      const post = worker.postMessage
      worker.postMessage = (message) => post(structuredClone(message))
      return worker
    }
    const prover = createProver({ artifacts, createWorker })
    const input = { secret: () => 'private' } as unknown as typeof steps.input
    const err = await prover.prove('deposit', input).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'witness', message: 'witness' })
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
  })

  it('keeps the engine and the queue after bad input', async () => {
    isolated()
    const setup = local()
    const prover = createProver({ artifacts, arkworksUrl, ...setup })
    const bad = prover.prove('deposit', { ...steps.input, amount: 70000n })
    const good = prover.prove('deposit', steps.input)
    await expect(bad).rejects.toThrow('witness')
    await expect(good).resolves.toHaveProperty('proof')
    expect(setup.used).toEqual(['arkworks', 'arkworks'])
    expect(setup.workers).toHaveLength(1)
  })
})

describe('load', () => {
  const requests = () => web.seen.length

  it('downloads the files once, before the first proof and for every later one', async () => {
    const prover = createProver({ artifacts, ...local() })
    const before = requests()
    await Promise.all([prover.load('deposit'), prover.load('deposit')])
    expect(requests() - before).toBe(2)
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
    await prover.load('deposit')
    expect(requests() - before).toBe(2)
  })

  it('lets a proof wait for a download in progress', async () => {
    const prover = createProver({ artifacts, ...local() })
    const before = requests()
    const loading = prover.load('deposit')
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
    await loading
    expect(requests() - before).toBe(2)
  })

  it('keeps the files when the circuit changes or the worker breaks', async () => {
    isolated()
    const two = { ...artifacts, ragequit: { wasm: pin('sums.wasm'), zkey: pin('sums.zkey') } }
    const breaks: ProveReply = { ok: false, code: 'engine', broken: true }
    const setup = local(async ({ engine }) => (engine === 'arkworks' ? breaks : undefined))
    const prover = createProver({ artifacts: two, arkworksUrl, ...setup })
    await Promise.all([prover.load('deposit'), prover.load('ragequit')])
    const before = requests()
    await prover.prove('deposit', steps.input)
    await prover.prove('ragequit', sums.input)
    await prover.prove('deposit', steps.input)
    expect(setup.workers).toHaveLength(2)
    expect(requests()).toBe(before)
  })

  it('leaves the download to the proof after a failure', async () => {
    const get = globalThis.fetch
    const prover = createProver({ artifacts, ...local() })
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')))
    await expect(prover.load('deposit')).rejects.toThrow('artifact download')
    await expect(prover.prove('deposit', steps.input)).rejects.toThrow('artifact download')
    vi.stubGlobal('fetch', get)
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
    await expect(prover.load('deposit')).resolves.toBeUndefined()
  })

  it('refuses files that are changed or not listed', async () => {
    const prover = createProver({ artifacts: { ragequit: artifacts.ragequit }, ...local() })
    await expect(prover.load('ragequit')).rejects.toThrow('artifact hash')
    await expect(prover.prove('ragequit', steps.input)).rejects.toThrow('artifact hash')
    await expect(prover.load('deposit')).rejects.toThrow('circuit unavailable')
  })

  it('downloads again if the browser dropped the files', async () => {
    const make = vi.spyOn(URL, 'createObjectURL')
    const prover = createProver({ artifacts, ...local() })
    await prover.load('deposit')
    for (const { value } of make.mock.results) URL.revokeObjectURL(value as string)
    const before = requests()
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
    expect(requests() - before).toBe(2)
    make.mockRestore()
  })

  it('stops with the prover, and lets go of the files', async () => {
    const free = vi.spyOn(URL, 'revokeObjectURL')
    const prover = createProver({ artifacts, ...local() })
    await prover.load('deposit')
    prover.close()
    await vi.waitFor(() => expect(free).toHaveBeenCalledTimes(2))
    await expect(prover.load('deposit')).rejects.toThrow('closed')
    const early = createProver({ artifacts, ...local() })
    const loading = expect(early.load('deposit')).rejects.toThrow('artifact download')
    early.close()
    await loading
    free.mockRestore()
  })
})

describe('when arkworks breaks', () => {
  const broken: ProveReply = { ok: false, code: 'engine', broken: true }

  it('makes the same proof with snarkjs in a new worker and stays there', async () => {
    isolated()
    const setup = local(async ({ engine }) => (engine === 'arkworks' ? broken : undefined))
    const prover = createProver({ artifacts, arkworksUrl, ...setup })
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
    expect(setup.used).toEqual(['arkworks', 'snarkjs', 'snarkjs'])
    expect(setup.workers).toHaveLength(2)
    // A phone has no room for the broken one, which may still hold the witness.
    expect(setup.stopped).toEqual([setup.workers[0]])
    expect(prover.engine).toBe('snarkjs')
  })

  it('reports a failure of snarkjs too', async () => {
    const prover = createProver({ artifacts, ...local(async () => broken) })
    await expect(prover.prove('deposit', steps.input)).rejects.toMatchObject({ code: 'engine' })
  })

  it('falls back when the worker crashes', async () => {
    isolated()
    const setup = local(async ({ engine }) => {
      if (engine === 'snarkjs') return undefined
      setup.workers[0].onerror?.({} as ErrorEvent)
      return new Promise(() => {})
    })
    const prover = createProver({ artifacts, arkworksUrl, ...setup })
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
  })

  it('falls back when a proof hangs', async () => {
    isolated()
    const setup = local(({ engine }) => {
      if (engine === 'snarkjs') return Promise.resolve(undefined)
      setup.workers[0].onmessage?.({ data: { proving: true } } as MessageEvent<ProveReply>)
      return new Promise(() => {})
    })
    const prover = createProver({ artifacts, arkworksUrl, timeoutMs: 1500, ...setup })
    await expect(prover.prove('deposit', steps.input)).resolves.toHaveProperty('proof')
    expect(setup.used).toEqual(['arkworks', 'snarkjs'])
  })

  it('keeps the engine when a download is too slow', async () => {
    isolated()
    const setup = local(() => new Promise(() => {}))
    const prover = createProver({ artifacts, arkworksUrl, timeoutMs: 1000, ...setup })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const slow = expect(prover.prove('deposit', steps.input)).rejects.toThrow('artifact download')
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    await slow
    vi.useRealTimers()
    expect(prover.engine).toBe('arkworks')
  })

  it('reports an engine that cannot start', async () => {
    const session = new ProvingSession(() => Promise.reject(new Error('no threads')))
    const message = {
      engine: 'arkworks',
      threads: 4,
      files: artifacts.deposit!,
      input: {},
    } as const
    expect(await session.answer(message, () => {})).toEqual(broken)
  })

  it('reports a worker that cannot be created', async () => {
    const createWorker = () => {
      throw new Error('blocked')
    }
    const prover = createProver({ artifacts, createWorker })
    await expect(prover.prove('deposit', steps.input)).rejects.toMatchObject({ code: 'engine' })
  })
})

describe('close', () => {
  it('fails the proof in progress and later ones', async () => {
    const setup = local(() => new Promise(() => {}))
    const prover = createProver({ artifacts, ...setup })
    const waiting = expect(prover.prove('deposit', steps.input)).rejects.toThrow('closed')
    await vi.waitFor(() => expect(setup.used).toHaveLength(1))
    prover.close()
    expect(setup.stopped).toEqual(setup.workers)
    await waiting
    await expect(prover.prove('deposit', steps.input)).rejects.toThrow('closed')
  })
})

describe('defaultThreads', () => {
  it('takes at most eight', () => {
    for (const [cores, threads] of [
      [2, 2],
      [8, 8],
      [12, 8],
      [0, 1],
    ]) {
      vi.stubGlobal('navigator', { hardwareConcurrency: cores })
      expect(defaultThreads()).toBe(threads)
    }
  })
})

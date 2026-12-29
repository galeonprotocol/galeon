// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  type OpenJob,
  type OpenRequest,
  type OpenResponse,
  type OpenWorker,
  type EnvelopeOpener,
  type X25519,
  answerOpen,
  checkHeader,
  ENVELOPE_KEM,
  HEADER_SIZE,
  checkOpener,
  envelopeJob,
  hpkeOpener,
  loadSodiumX25519,
  localOpener,
  nobleX25519,
  operations,
  scan,
  workerOpener,
} from '../src/index.js'
import { openerTest } from '../src/opener.js'
import { type Scenario, scenario } from './fixture.js'
import { rejection } from './helpers.js'

let s: Scenario
let jobs: OpenJob[]

beforeAll(async () => {
  s = await scenario()
  jobs = operations(s.chain.log).flatMap((e) =>
    e.outputs.map((o, slot) => {
      const wire = e.envelopes[slot]
      checkHeader(wire)
      const role = e.kind === 'deposit' ? ('deposit' as const) : ('transfer' as const)
      return envelopeJob(s.chain.config, wire, { role, slot, commitment: o.cm })
    })
  )
})

const hex = (xs: readonly (Uint8Array | null)[]) =>
  xs.map((x) => (x ? Buffer.from(x).toString('hex') : null))

/** A worker that runs in this thread, with the same message shapes as a real one. */
function inThread(): OpenWorker {
  const w: OpenWorker = {
    onmessage: null,
    postMessage(req: OpenRequest) {
      void answerOpen(structuredClone(req)).then((data: OpenResponse) => w.onmessage?.({ data }))
    },
    terminate() {},
  }
  return w
}

describe('envelope openers', () => {
  it('give the same plaintexts as the HPKE library, for every key', async () => {
    const sodium = await loadSodiumX25519()
    for (const keys of [s.rotated, ...s.others]) {
      const want = hex(await hpkeOpener.openAll(keys.view, jobs))
      expect(want.some((x) => x !== null)).toBe(true)
      expect(hex(await localOpener(nobleX25519).openAll(keys.view, jobs))).toEqual(want)
      expect(hex(await localOpener(sodium).openAll(keys.view, jobs))).toEqual(want)
    }
  })

  it('read a low-order or wrong encapsulated key as not ours', async () => {
    const sodium = await loadSodiumX25519()
    const zero = { ...jobs[0], enc: new Uint8Array(32) }
    const one = { ...jobs[0], enc: Uint8Array.of(1, ...new Uint8Array(31)) }
    const flipped = { ...jobs[0], aad: jobs[0].aad.map((x, i) => (i === 0 ? x ^ 1 : x)) }
    for (const opener of [hpkeOpener, localOpener(nobleX25519), localOpener(sodium)]) {
      expect(await opener.openAll(s.rotated.view, [zero, one, flipped])).toEqual([null, null, null])
    }
  })

  it('split across workers in order, with either backend', async () => {
    const want = hex(await hpkeOpener.openAll(s.rotated.view, jobs))
    for (const backend of ['noble', 'sodium'] as const) {
      for (const size of [1, 3, 64]) {
        const pool = workerOpener({ spawn: inThread, size, backend })
        expect(hex(await pool.openAll(s.rotated.view, jobs))).toEqual(want)
        expect(await pool.openAll(s.rotated.view, [])).toEqual([])
        pool.close()
      }
    }
  })

  it('pass a worker failure on as an error', async () => {
    const broken = (): OpenWorker => {
      const w: OpenWorker = {
        onmessage: null,
        postMessage: (req) => w.onmessage?.({ data: { id: req.id, error: 'worker failed' } }),
        terminate() {},
      }
      return w
    }
    const pool = workerOpener({ spawn: broken, size: 2, backend: 'noble' })
    await expect(pool.openAll(s.rotated.view, jobs)).rejects.toThrow('worker failed')
  })
})

describe('an engine that breaks', () => {
  // Every encoding of the points of small order: the five values, their other form where it
  // still fits, and all of them with the bit X25519 ignores.
  const P = 2n ** 255n - 19n
  const EIGHT = [
    325606250916557431795983626356110631294008115727848805560023387167927233504n,
    39382357235489614581723060781553021112529911719440698176882885853963445705823n,
  ]
  const small = [0n, 1n, P - 1n, ...EIGHT, P, P + 1n].flatMap((x) => [x, x + 2n ** 255n])
  const wire = (x: bigint) =>
    Uint8Array.from({ length: 32 }, (_, i) => Number((x >> BigInt(8 * i)) & 0xffn))

  it('is told apart from a key no envelope may carry', async () => {
    const secret = new Uint8Array(32).fill(7)
    for (const x of [nobleX25519, await loadSodiumX25519()]) {
      for (const u of small) expect(x.shared(secret, wire(u)), `${x.name} ${u}`).toBeNull()
      expect(x.shared(secret, wire(9n))).toHaveLength(32)
      expect(() => x.shared(new Uint8Array(5), wire(9n))).toThrow()
    }
  })

  it('stops the scan halfway instead of hiding the rest of the money', async () => {
    const libsodium = (await import('libsodium-wrappers')).default
    const real = libsodium.crypto_scalarmult
    const mult = vi.spyOn(libsodium, 'crypto_scalarmult')
    let calls = 0
    mult.mockImplementation(((...args: Parameters<typeof real>) => {
      if (++calls > 5) throw new WebAssembly.RuntimeError('unreachable')
      return real(...args)
    }) as typeof real)
    try {
      const opener = localOpener(await loadSodiumX25519())
      await expect(scan(s.rotated, s.chain.log, { opener })).rejects.toThrow('unreachable')
    } finally {
      mult.mockRestore()
    }
  })

  it('is not taken for an envelope of someone else by the cipher either', async () => {
    const short: X25519 = { ...nobleX25519, shared: () => new Uint8Array(32) }
    const opener = localOpener(short)
    const job = { ...jobs[0], ct: 'not bytes' as unknown as Uint8Array }
    await expect(opener.openAll(s.rotated.view, [job])).rejects.toThrow()
    expect(await opener.openAll(s.rotated.view, [jobs[0]])).toEqual([null])
  })
})

describe('opener check before a scan', () => {
  it('passes every working opener', async () => {
    const sodium = await loadSodiumX25519()
    const pool = workerOpener({ spawn: inThread, size: 2, backend: 'sodium' })
    for (const opener of [hpkeOpener, localOpener(nobleX25519), localOpener(sodium), pool]) {
      await checkOpener(opener, s.rotated.view)
    }
    pool.close()
  })

  it('rejects an opener that finds nothing, opens anything, or loses results', async () => {
    const real = localOpener(nobleX25519)
    const broken: EnvelopeOpener[] = [
      { openAll: async (_, jobs) => jobs.map(() => null) },
      { openAll: async (_, jobs) => jobs.map(() => new Uint8Array(32)) },
      { openAll: async (view, jobs) => (await real.openAll(view, jobs)).slice(0, 1) },
      { openAll: async (view, jobs) => (await real.openAll(view, jobs)).reverse() },
      {
        openAll: async (view, jobs) =>
          real.openAll(
            view,
            jobs.map(() => jobs[1])
          ),
      },
    ]
    for (const opener of broken) {
      expect(await rejection(() => checkOpener(opener, s.rotated.view))).toBe('opener')
    }
  })

  it('seals its test message under the current header, bound as associated data', async () => {
    const test = await openerTest(s.rotated.view)
    const [good, changed] = test.jobs
    const header = good.aad.subarray(good.aad.length - HEADER_SIZE)
    expect(Buffer.from(header.subarray(0, 2)).toString('hex')).toBe('0201')
    expect(Buffer.from(header.subarray(2, 34))).toEqual(Buffer.from(good.enc))
    const diff = [...good.aad].flatMap((x, i) => (x === changed.aad[i] ? [] : [i]))
    expect(diff).toEqual([good.aad.length - HEADER_SIZE + 1])
    expect(changed.aad[diff[0]]).toBe(ENVELOPE_KEM.X25519_MLKEM)
  })

  it('rejects an opener that ignores the bound header', async () => {
    const real = localOpener(nobleX25519)
    const unbound: EnvelopeOpener = {
      openAll: (view, jobs) =>
        real.openAll(
          view,
          jobs.map((j) => ({ ...j, aad: jobs[0].aad }))
        ),
    }
    expect(await rejection(() => checkOpener(unbound, s.rotated.view))).toBe('opener')
  })

  it('rejects a pool where only a later worker is broken', async () => {
    for (const bad of [1, 2, 3]) {
      let spawned = 0
      const spawn = (): OpenWorker => {
        if (spawned++ !== bad) return inThread()
        const w: OpenWorker = {
          onmessage: null,
          postMessage: (req) =>
            w.onmessage?.({ data: { id: req.id, results: req.jobs.map(() => null) } }),
          terminate() {},
        }
        return w
      }
      const pool = workerOpener({ spawn, size: 4, backend: 'noble' })
      expect(await rejection(() => checkOpener(pool, s.rotated.view))).toBe('opener')
      pool.close()
    }
  })

  it('stops a scan with a broken opener instead of returning an empty wallet', async () => {
    let calls = 0
    const silent: EnvelopeOpener = {
      openAll: async (_, jobs) => {
        calls++
        return jobs.map(() => null)
      },
    }
    expect(await rejection(() => scan(s.rotated, s.chain.log, { opener: silent }))).toBe('opener')
    expect(calls).toBe(1)
    const found = await scan(s.rotated, s.chain.log, { opener: localOpener(nobleX25519) })
    expect(found.notes.length).toBeGreaterThan(0)
  })

  it('passes on an error the opener throws', async () => {
    const failing: EnvelopeOpener = {
      openAll: () => Promise.reject(new Error('backend failed')),
    }
    await expect(checkOpener(failing, s.rotated.view)).rejects.toThrow('backend failed')
  })
})

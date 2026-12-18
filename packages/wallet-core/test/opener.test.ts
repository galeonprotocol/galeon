// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type OpenJob,
  type OpenRequest,
  type OpenResponse,
  type OpenWorker,
  answerOpen,
  checkHeader,
  envelopeJob,
  hpkeOpener,
  loadSodiumX25519,
  localOpener,
  nobleX25519,
  operations,
  workerOpener,
} from '../src/index.js'
import { type Scenario, scenario } from './fixture.js'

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

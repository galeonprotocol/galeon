// SPDX-License-Identifier: GPL-3.0-or-later
// The committed verification keys, against real proofs made with the matching proving keys.
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { CIRCUITS } from '../src/circuits.mjs'
import { committed, describeFile, readJson } from '../src/files.mjs'
import { alterations, cases, verify, vkeyIn } from './cases.mjs'

const manifest = readJson(join(committed, 'manifest.json'))
const proofOf = (name) => readJson(join(import.meta.dirname, 'proofs', name + '.json'))

describe.each(CIRCUITS)('committed key for %s', (name) => {
  const vkey = vkeyIn(committed, name)
  const { signals } = cases[name]

  it('is the one in the manifest', () => {
    expect(describeFile(join(committed, name + '.vkey.json'))).toEqual(
      manifest.files[name + '.vkey.json']
    )
    expect([vkey.protocol, vkey.curve, vkey.nPublic]).toEqual([
      'groth16',
      'bls12381',
      Object.keys(signals).length,
    ])
    expect(vkey.IC).toHaveLength(vkey.nPublic + 1)
    expect(vkey.vk_delta_2).not.toEqual(vkey.vk_gamma_2)
  })

  it('accepts a real proof with the signals in the order of the manifest', async () => {
    const real = proofOf(name)
    expect(manifest.circuits[name].signals).toEqual(Object.keys(signals))
    expect(real.publicSignals).toEqual(Object.values(signals).map(String))
    expect(await verify(vkey, real)).toBe(true)
  })

  it.each(Object.entries(alterations(vkey, proofOf(name))))('refuses: %s', async (_, altered) => {
    expect(await verify(vkey, altered)).toBe(false)
  })

  it('refuses proofs of the other circuits', async () => {
    for (const other of CIRCUITS.filter((x) => x !== name)) {
      const { proof } = proofOf(other)
      expect(await verify(vkey, { ...proofOf(name), proof })).toBe(false)
    }
  })
})

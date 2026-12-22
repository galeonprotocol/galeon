// SPDX-License-Identifier: GPL-3.0-or-later
import { groth16, zKey } from 'snarkjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { type LoadedKey, arkworks, calculateWitness, snarkjs } from '../src/engines.js'
import type { Groth16Result } from '../src/protocol.js'
import { changed, rust, steps } from './files.js'

// Real proofs in both provers. snarkjs checks them, so neither prover marks its own work.
describe.each([
  ['arkworks', arkworks(rust)],
  ['snarkjs', snarkjs],
])('%s', (_, engine) => {
  let vkey: unknown
  let key: LoadedKey
  let witness: Uint8Array
  let made: Groth16Result

  beforeAll(async () => {
    vkey = await zKey.exportVerificationKey(steps.zkey)
    key = await engine(steps.zkey)
    witness = await calculateWitness(steps.wasm, steps.input)
    made = await key.prove(witness)
  })

  it('makes a valid proof with the expected public signals', async () => {
    expect(made.publicSignals).toHaveLength(2)
    expect(made.publicSignals[1]).toBe('42')
    expect(await groth16.verify(vkey, made.publicSignals, made.proof)).toBe(true)
  })

  it('makes proofs that fail when a public signal changes', async () => {
    for (const i of [0, 1]) {
      const signals = made.publicSignals.map((x, j) => (i === j ? String(BigInt(x) + 1n) : x))
      expect(await groth16.verify(vkey, signals, made.proof)).toBe(false)
    }
  })

  it('makes proofs that fail when a point changes', async () => {
    const { proof } = await key.prove(witness)
    for (const altered of [
      { ...made.proof, pi_a: proof.pi_a },
      { ...made.proof, pi_b: proof.pi_b },
      { ...made.proof, pi_c: proof.pi_c },
    ]) {
      expect(await groth16.verify(vkey, made.publicSignals, altered)).toBe(false)
    }
  })

  it('refuses a witness that breaks the circuit', async () => {
    const altered = changed(witness, witness.length - 32)
    await expect(key.prove(altered)).rejects.toMatchObject({ code: 'proof rejected' })
    await expect(key.prove(witness.subarray(0, 100))).rejects.toMatchObject({
      code: 'proof rejected',
      broken: false,
    })
    expect(await key.prove(witness)).toHaveProperty('proof')
  })

  it('refuses a damaged key', async () => {
    await expect(engine(steps.zkey.subarray(0, 300))).rejects.toMatchObject({ code: 'key' })
  })
})

describe('calculateWitness', () => {
  it('refuses input that breaks the circuit without quoting it', async () => {
    for (const input of [{ ...steps.input, amount: 65536n }, { secret: 987654321n }]) {
      const err = await calculateWitness(steps.wasm, input).catch((e: unknown) => e)
      expect(err).toMatchObject({ code: 'witness', message: 'witness' })
      expect(err).not.toHaveProperty('cause')
    }
  })
})

describe('arkworks', () => {
  it('reports a trap as a broken engine', async () => {
    class Trapped {
      constructor() {
        throw new WebAssembly.RuntimeError('unreachable')
      }
      prove = () => new Uint8Array()
      free = () => {}
    }
    await expect(arkworks({ Prover: Trapped })(steps.zkey)).rejects.toMatchObject({
      code: 'engine',
      broken: true,
    })
  })
})

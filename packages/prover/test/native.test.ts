// SPDX-License-Identifier: GPL-3.0-or-later
// The prover as a program, which the app's tests use. Build it with `build:native`.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { groth16, zKey } from 'snarkjs'
import { expect, it } from 'vitest'
import { calculateWitness } from '../src/engines.js'
import { changed, steps } from './files.js'

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url))
const run = (key: string, ...witnesses: Uint8Array[]) => {
  const input = witnesses.flatMap((witness) => {
    const size = Buffer.alloc(4)
    size.writeUInt32LE(witness.length)
    return [size, witness]
  })
  const program = path('../rust/target/release/prove')
  const { status, stdout, stderr } = spawnSync(program, [path(key)], {
    input: Buffer.concat(input),
    encoding: 'utf8',
  })
  const lines = stdout.trim().split('\n').filter(Boolean)
  return { status, stderr, answers: lines.map((line) => JSON.parse(line)) }
}

it('answers each witness in turn, with a proof that snarkjs accepts or a refusal', async () => {
  const good = await calculateWitness(steps.wasm, steps.input)
  const bad = changed(good, good.length - 32)
  const { status, answers } = run('circuit/.work/steps.zkey', good, bad, good)
  expect(status).toBe(0)
  expect(answers).toHaveLength(3)
  expect(answers[1]).toEqual({ error: expect.any(String) })
  const vkey = await zKey.exportVerificationKey(steps.zkey)
  for (const { proof, publicSignals } of [answers[0], answers[2]]) {
    expect(publicSignals[1]).toBe('42')
    expect(await groth16.verify(vkey, publicSignals, proof)).toBe(true)
    expect(await groth16.verify(vkey, [publicSignals[0], '43'], proof)).toBe(false)
  }
})

it('stops on a file that is not a key', () => {
  const { status, stderr } = run('circuit/steps.wasm')
  expect(status).not.toBe(0)
  expect(stderr).not.toBe('')
})

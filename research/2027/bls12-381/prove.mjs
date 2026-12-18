// SPDX-License-Identifier: GPL-3.0-or-later
// Proves each circuit with both systems, rejects altered proofs and reports times.
// Set RAPIDSNARK to a rapidsnark 0.1.0 prover to time native proving too.
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import * as snarkjs from 'snarkjs'
import { json, modulus, run, save, shapes, systems, work } from './common.mjs'
import { cases } from './fixture.mjs'

const rounds = 6
const native = process.env.RAPIDSNARK
const median = (list) => {
  const sorted = list.slice(1).sort((a, b) => a - b) // the first round warms up
  return Math.round(sorted[Math.floor(sorted.length / 2)])
}
async function timed(times, fn) {
  const start = performance.now()
  const result = await fn()
  times.push(performance.now() - start)
  return result
}
async function trial(shape, system) {
  const stem = `${shape}.${system}`
  const vkey = json(stem + '.vkey.json')
  const witness = work + shape + '.wtns'
  const { input, signals } = cases[shape]
  const verify = (pub, proof) => snarkjs[system].verify(vkey, pub, proof)
  assert.equal(vkey.curve, 'bls12381')
  await snarkjs.wtns.calculate(input, `${work}${shape}_js/${shape}.wasm`, witness)

  const js = []
  const fast = []
  let result
  for (let i = 0; i < rounds; i++) {
    result = await timed(js, () => snarkjs[system].prove(work + stem + '.zkey', witness))
    assert.deepEqual(result.publicSignals.map(BigInt), signals)
    assert(await verify(result.publicSignals, result.proof))
    if (!native) continue
    const out = [work + stem + '.native.json', work + stem + '.native.pub.json']
    await timed(fast, () => run(native, [work + stem + '.zkey', witness, ...out]))
    const proof = { ...json(stem + '.native.json'), curve: 'bls12381' }
    assert(await verify(json(stem + '.native.pub.json'), proof))
  }
  const { proof, publicSignals } = result
  for (let i = 0; i < publicSignals.length; i++) {
    const changed = publicSignals.with(i, String((BigInt(publicSignals[i]) + 1n) % modulus))
    assert(!(await verify(changed, proof)))
  }
  const [a, b] = system === 'groth16' ? ['pi_a', 'pi_c'] : ['A', 'B']
  assert(!(await verify(publicSignals, { ...proof, [a]: proof[b] })))
  save(stem + '.proof.json', proof)
  save(stem + '.public.json', publicSignals)
  return {
    circuit: shape,
    system,
    'key MB': (statSync(work + stem + '.zkey').size / 1e6).toFixed(2),
    'JS ms': median(js),
    'native ms': native ? median(fast) : '-',
    'altered, rejected': publicSignals.length + 1,
  }
}

console.log(cpus()[0].model, Math.round(totalmem() / 2 ** 30) + ' GB', 'Node', process.version)
const rows = []
for (const shape of shapes) for (const system of systems) rows.push(await trial(shape, system))
console.table(rows)
console.log('all proofs verified')
process.exit(0)

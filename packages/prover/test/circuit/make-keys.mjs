// SPDX-License-Identifier: GPL-3.0-or-later
// Makes throwaway keys for the test circuits, and the witness the Rust tests read, in .work/.
// The .r1cs and .wasm files come from circom 2.2.3:
//   circom <name>.circom -p bls12381 --O1 --r1cs --wasm
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { curves, powersOfTau, wtns, zKey } from 'snarkjs'

const here = (name) => join(import.meta.dirname, name)
const work = (name) => here(`.work/${name}`)
mkdirSync(here('.work'), { recursive: true })

const curve = await curves.getCurveFromName('bls12381')
await powersOfTau.newAccumulator(curve, 9, work('0.ptau'))
await powersOfTau.contribute(work('0.ptau'), work('1.ptau'), 'test', 'test only')
await powersOfTau.preparePhase2(work('1.ptau'), work('2.ptau'))
for (const name of ['steps', 'sums']) {
  await zKey.newZKey(here(`${name}.r1cs`), work('2.ptau'), work('0.zkey'))
  await zKey.contribute(work('0.zkey'), work(`${name}.zkey`), 'test', 'test only')
}
const out = { type: 'mem' }
await wtns.calculate({ secret: 123456789n, amount: 1000n, context: 42n }, here('steps.wasm'), out)
writeFileSync(work('steps.wtns'), out.data)
await curve.terminate()

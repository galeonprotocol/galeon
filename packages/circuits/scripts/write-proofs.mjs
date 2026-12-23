// SPDX-License-Identifier: GPL-3.0-or-later
// Writes one real proof per circuit to test/proofs/, needed only when the keys change:
//   node scripts/write-proofs.mjs <folder with the setup files>
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CIRCUITS } from '../src/circuits.mjs'
import { prove } from '../test/cases.mjs'

const target = join(import.meta.dirname, '../test/proofs')
mkdirSync(target, { recursive: true })
for (const name of CIRCUITS) {
  const proof = await prove(process.argv[2], name)
  writeFileSync(join(target, name + '.json'), JSON.stringify(proof, null, 2) + '\n')
}
process.exit(0) // snarkjs keeps its threads open

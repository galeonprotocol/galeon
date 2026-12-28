// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the circuits only:  pnpm --filter @galeon/circuits circuits
import { join } from 'node:path'
import { buildCircuits } from '../src/circuits.mjs'
import { work } from '../src/files.mjs'

const target = join(work, 'circuits')
console.log(JSON.stringify(await buildCircuits(target), null, 2))
console.log('circuits built in', target)
process.exit(0) // snarkjs keeps its threads open

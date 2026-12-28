// SPDX-License-Identifier: GPL-3.0-or-later
// Makes a new throwaway setup:  pnpm --filter @galeon/circuits make [folder]
import { join, resolve } from 'node:path'
import { work } from '../src/files.mjs'
import { makeSetup } from '../src/setup.mjs'

const folder = process.argv[2]
  ? resolve(process.env.INIT_CWD ?? '', process.argv[2])
  : join(work, 'new')
const run = process.env.GITHUB_RUN_ID ? Number(process.env.GITHUB_RUN_ID) : null
await makeSetup(folder, { run, log: (text) => console.log('>', text) })
console.log('setup ready in', folder)
process.exit(0) // snarkjs keeps its threads open

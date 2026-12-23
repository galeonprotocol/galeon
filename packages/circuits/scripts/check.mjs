// SPDX-License-Identifier: GPL-3.0-or-later
// Checks setup files against keys/:  pnpm --filter @galeon/circuits check [folder] [reference]
// A second folder replaces keys/ as the reference, to check a setup that isn't committed yet.
import { join, resolve } from 'node:path'
import { checkSetup } from '../src/check.mjs'
import { committed, work } from '../src/files.mjs'

const path = (arg) => resolve(process.env.INIT_CWD ?? '', arg)
const [folder = join(work, 'keys'), reference = committed] = process.argv.slice(2).map(path)
const manifest = await checkSetup(folder, { reference, log: (text) => console.log('>', text) })
for (const [name, { sha256, size }] of Object.entries(manifest.files)) {
  console.log(sha256, String(size).padStart(10), name)
}
console.log('OK: every file matches', reference)
process.exit(0) // snarkjs keeps its threads open

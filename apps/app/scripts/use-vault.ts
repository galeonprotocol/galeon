// SPDX-License-Identifier: GPL-3.0-or-later
// Writes a deployed vault into src/chain/deployment.ts, and sends nothing.
//   pnpm --filter @galeon/app vault:use <record.json> <relay's https address>
// See the README.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { networkFrom, withVault } from './lib/deployment-record.js'

const file = join(import.meta.dirname, '../src/chain/deployment.ts')

try {
  const [record, relay] = process.argv.slice(2)
  if (!record || !relay) throw new Error("use: vault:use <record.json> <relay's https address>")
  // pnpm runs this in the app's folder. The path is from where the person typed it.
  const path = resolve(process.env.INIT_CWD ?? '.', record)
  const network = networkFrom(JSON.parse(readFileSync(path, 'utf8')), relay)
  writeFileSync(file, withVault(readFileSync(file, 'utf8'), network))
  console.log(`The app now uses the vault ${network.vault}, from block ${network.startBlock}.`)
  console.log('Next: pnpm --filter @galeon/app organisation check')
} catch (err) {
  console.error(err instanceof Error ? err.message : 'failed')
  process.exitCode = 1
}

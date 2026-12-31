// SPDX-License-Identifier: GPL-3.0-or-later
// Prepares what goes to the host, and sends nothing. It asks the vault for its approvals first.
//   pnpm --filter @galeon/app host:app
//   pnpm --filter @galeon/app host:approvals
// See the README.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { deployed, deployment } from '../src/chain/deployment.js'
import { httpTransport } from '../src/chain/rpc.js'
import { ConnectionError } from '../src/vault/vault.js'
import { readApprovals, vaultApprovals } from './lib/commands.js'
import { appFolder, updateApprovals } from './lib/hosting.js'

const root = join(import.meta.dirname, '..')
const folder = join(root, 'hosting/app')
const list = join(root, 'approvals.json')

async function main(what?: string): Promise<void> {
  if (what !== 'app' && what !== 'approvals') throw new Error('use: app or approvals')
  if (!existsSync(list)) {
    throw new Error(
      `${list} is missing. \`approve\` writes it. For a new vault, write {"leaves":[]}.`
    )
  }
  const { network, binding } = deployed(deployment)
  const leaves = readApprovals(list)
  const transport = httpTransport(network.rpcUrl)
  const approvals = { leaves, vault: await vaultApprovals({ network, transport, binding }) }
  if (what === 'app') appFolder(join(root, 'dist'), approvals, folder)
  else updateApprovals(approvals, folder)
  console.log(`Ready in apps/app/hosting/app, ${leaves.length} approved`)
}

main(process.argv[2]).catch((err: unknown) => {
  const offline = err instanceof ConnectionError
  if (offline) console.error("The vault's node didn't answer, so nothing changed. Try again.")
  else console.error(err instanceof Error ? err.message : 'failed')
  process.exitCode = 1
})

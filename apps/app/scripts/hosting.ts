// SPDX-License-Identifier: GPL-3.0-or-later
// Prepares what goes to the host, and sends nothing.
//   pnpm --filter @galeon/app host:app
//   pnpm --filter @galeon/app host:approvals
// See the README.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { approvalsJson, readApprovals } from './lib/commands.js'
import { appFolder, updateApprovals } from './lib/hosting.js'

const root = join(import.meta.dirname, '..')
const folder = join(root, 'hosting/app')
const list = join(root, 'approvals.json')
const [what] = process.argv.slice(2)
if (what !== 'app' && what !== 'approvals') throw new Error('use: app or approvals')
// Someone else may have it. An empty list online would show everyone's money as waiting.
if (!existsSync(list)) {
  throw new Error(
    `${list} is missing. \`approve\` writes it. For a new vault, write {"leaves":[]}.`
  )
}
const leaves = readApprovals(list)
if (what === 'app') appFolder(join(root, 'dist'), approvalsJson(leaves), folder)
else updateApprovals(approvalsJson(leaves), folder)
console.log(`Ready in apps/app/hosting/app, ${leaves.length} approved`)

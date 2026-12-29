// SPDX-License-Identifier: GPL-3.0-or-later
// Prepares what goes to the host, and sends nothing.
//   pnpm --filter @galeon/app host:app
//   pnpm --filter @galeon/app host:approvals
// See the README.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { approvalsJson, readApprovals } from './lib/commands.js'
import { appFolder, approvalsFolder } from './lib/hosting.js'

const root = join(import.meta.dirname, '..')
const [what] = process.argv.slice(2)
if (what === 'app') appFolder(join(root, 'dist'), join(root, 'hosting/app'))
else if (what === 'approvals') {
  const list = join(root, 'approvals.json')
  // Someone else may have it. An empty list online would show everyone's money as waiting.
  if (!existsSync(list)) throw new Error(`${list} is missing. \`approve\` writes it.`)
  const leaves = readApprovals(list)
  approvalsFolder(approvalsJson(leaves), join(root, 'hosting/approvals'))
  console.log(`${leaves.length} approved`)
} else throw new Error('use: app or approvals')
console.log(`Ready in apps/app/hosting/${what}`)

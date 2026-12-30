// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-064
//
// The commit that a folder is at, for a bundle that names where it comes from.
import { execFileSync } from 'node:child_process'

/**
 * Refuses a working tree with any change or new file that git doesn't ignore. With `allowChanges` it returns
 * null for such a tree, and the deployment to Base Sepolia refuses a bundle without a commit.
 */
export function commitOf(folder, allowChanges = false) {
  const git = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8' }).trim()
  const changes = git('status', '--porcelain', '--untracked-files=normal')
  if (!changes) return git('rev-parse', 'HEAD')
  if (allowChanges) return null
  throw new Error('Refused: the working tree has changes. Commit them first:\n' + changes)
}

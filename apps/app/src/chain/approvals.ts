// SPDX-License-Identifier: GPL-3.0-or-later
// The approval service's public list. The vault keeps only its root, so the list is worth
// nothing until that root matches.
import { MODULUS, Trees, rootOf } from '@galeon/wallet-core'
import type { TreeSummary } from './binding.js'
import { TIMEOUT_MS, readJson } from './rpc.js'

/** The approved leaves in order, or none if the list can't be read. */
export type ReadApprovals = () => Promise<readonly bigint[]>

/** What the vault should hold for this list. */
export function approvalSummary(leaves: readonly bigint[]): TreeSummary {
  const { asp } = new Trees()
  if (leaves.length) asp.insertMany([...leaves])
  return { root: rootOf(asp), size: asp.size }
}

export function parseApprovals(json: unknown): readonly bigint[] {
  const leaves = (json as { leaves?: unknown } | null)?.leaves
  if (!Array.isArray(leaves)) return []
  const valid = leaves.every((x) => typeof x === 'string' && /^\d{1,78}$/.test(x))
  const values = valid ? leaves.map(BigInt) : []
  return values.every((x) => x < MODULUS) ? values : []
}

export const httpApprovals =
  (url: string, fetcher: typeof fetch = fetch): ReadApprovals =>
  async () => {
    try {
      const response = await fetcher(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      return response.ok ? parseApprovals(await readJson(response)) : []
    } catch {
      return []
    }
  }

// SPDX-License-Identifier: GPL-3.0-or-later
// Optional end-of-history check: compares the rebuilt trees and running hashes with values
// read from the vault, instead of rechecking the roots in every past proof.
import { check } from './errors.js'
import { type WalletEvent, outputLeaves, spends } from './events.js'
import { type Canonical, digest, same } from './transcript.js'
import { type Trees, rootOf } from './trees.js'

export interface TreeState {
  readonly size: number
  readonly root: bigint
}

/** A count and a hash chained over values in order, starting from 32 zero bytes. */
export interface RunningHash {
  readonly count: number
  readonly running: string
}

/** Final state of the vault the wallet compares against, as read from the vault. */
export interface VaultState {
  readonly keystore: TreeState
  readonly asp: TreeState
  readonly state: TreeState
  /** Over the nullifiers of every spend, in order. */
  readonly nullifiers: RunningHash
  /** Over the commitment of every output, in order. */
  readonly commitments: RunningHash
}

export const RUNNING_START = '00'.repeat(32)

export function runningHash(values: readonly bigint[]): RunningHash {
  let h = RUNNING_START
  for (const x of values) h = digest([h, x])
  return { count: values.length, running: h }
}

const treeState = (t: Trees['state']): TreeState => ({ size: t.size, root: rootOf(t) })

/** The vault state that `log` ends in, given its trees. */
export function vaultStateOf(trees: Trees, log: readonly WalletEvent[]): VaultState {
  return {
    keystore: treeState(trees.keystore),
    asp: treeState(trees.asp),
    state: treeState(trees.state),
    nullifiers: runningHash(spends(log).map((e) => e.nullifier)),
    commitments: runningHash(outputLeaves(log).map((o) => o.cm)),
  }
}

const transcript = (s: VaultState): Canonical => ({
  ...s,
  keystore: { ...s.keystore },
  asp: { ...s.asp },
  state: { ...s.state },
  nullifiers: { ...s.nullifiers },
  commitments: { ...s.commitments },
})

/** Throws `final state` unless the trees and running hashes of `log` match `expected`. */
export function checkFinalState(
  trees: Trees,
  log: readonly WalletEvent[],
  expected: VaultState
): void {
  const ok =
    typeof expected === 'object' &&
    expected !== null &&
    same(transcript(vaultStateOf(trees, log)), transcript(expected))
  check(ok, 'final state')
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Optional end-of-history check: compares the rebuilt trees and running hashes with values
// read from the vault, instead of rechecking the roots in every past proof.
import { fromHex, toHex, utf8ToBytes } from './bytes.js'
import { keccak, taggedHash } from './calls.js'
import { check } from './errors.js'
import { type WalletEvent, operations, spentNullifiers } from './events.js'
import { type Canonical, same } from './transcript.js'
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
  /** Over the leaf index, commitment and envelope hash of every output, in order. */
  readonly deliveries: RunningHash
}

/** Where both running hashes start. */
export const NO_HASH: RunningHash = Object.freeze({ count: 0, running: toHex(new Uint8Array(32)) })

/** The vault's running hash of spent nullifiers, from the start or going on from `before`. */
export function spentHash(nullifiers: readonly bigint[], before = NO_HASH): RunningHash {
  let h = fromHex(before.running)
  for (const x of nullifiers) h = taggedHash('spent', h, x)
  return { count: before.count + nullifiers.length, running: toHex(h) }
}

/**
 * A vault stores bytes, so text that isn't lowercase hex can only come from a bad source, and a scan
 * wouldn't open it. It gets a hash that no longer matches the vault, instead of an error that would
 * name one envelope.
 */
const envelopeHash = (text: string): Uint8Array =>
  keccak(/^([0-9a-f]{2})*$/.test(text) ? fromHex(text) : utf8ToBytes(text))

/**
 * The vault's running hash of outputs, from the start or going on from `before`. It catches an
 * envelope that is missing or altered.
 */
export function deliveredHash(log: readonly WalletEvent[], before = NO_HASH): RunningHash {
  let h = fromHex(before.running)
  let { count } = before
  for (const e of operations(log)) {
    e.outputs.forEach(({ leaf, cm }, slot) => {
      check(typeof e.envelopes[slot] === 'string', 'output count')
      h = taggedHash('delivered', h, BigInt(leaf), cm, envelopeHash(e.envelopes[slot]))
      count++
    })
  }
  return { count, running: toHex(h) }
}

const treeState = (t: Trees['state']): TreeState => ({ size: t.size, root: rootOf(t) })

/** The vault state that `log` ends in, given its trees. */
export function vaultStateOf(trees: Trees, log: readonly WalletEvent[]): VaultState {
  return {
    keystore: treeState(trees.keystore),
    asp: treeState(trees.asp),
    state: treeState(trees.state),
    nullifiers: spentHash(spentNullifiers(log)),
    deliveries: deliveredHash(log),
  }
}

const transcript = (s: VaultState): Canonical => ({
  ...s,
  keystore: { ...s.keystore },
  asp: { ...s.asp },
  state: { ...s.state },
  nullifiers: { ...s.nullifiers },
  deliveries: { ...s.deliveries },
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

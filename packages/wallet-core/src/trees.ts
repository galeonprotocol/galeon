// SPDX-License-Identifier: GPL-3.0-or-later
// The three trees the circuits prove against, rebuilt from public events.
import { LeanIMT } from '@zk-kit/lean-imt'
import { check } from './errors.js'
import { type KeyEvent, type OutputLeaf, type WalletEvent, isOperation } from './events.js'
import { H, MODULUS, NOTE_TAG } from './field.js'

/** Maximum depths of the circuits' trees. */
export const DEPTH = Object.freeze({ keystore: 18, state: 22, asp: 18 })

export const stateLeaf = (o: Pick<OutputLeaf, 'cm' | 'time'>): bigint => H(NOTE_TAG, o.cm, o.time)
/**
 * A key number above the field size counts as what is left after it, so that one such record doesn't
 * stop every wallet. The vault's root still decides.
 */
export const keyLeaf = (k: Pick<KeyEvent, 'owner' | 'nkh' | 'auth'>): bigint =>
  H(k.owner, k.nkh % MODULUS, k.auth % MODULUS)

const newTree = (): LeanIMT<bigint> => new LeanIMT<bigint>((a, b) => H(a, b))

/** Trees kept up to date one event at a time. A key rotation replaces its owner's leaf. */
export class Trees {
  readonly keystore = newTree()
  readonly asp = newTree()
  readonly state = newTree()
  readonly #owners = new Map<bigint, number>()

  /** Trees of a whole log, built in one batch. */
  static of(log: readonly WalletEvent[]): Trees {
    return new Trees().extend(log)
  }

  /** Adds one event, updating every level on the way: use for replays that read each root. */
  apply(e: WalletEvent): void {
    if (e.kind === 'key') {
      const at = this.#owners.get(e.owner)
      if (at === undefined) {
        this.#owners.set(e.owner, this.keystore.size)
        this.keystore.insert(keyLeaf(e))
      } else this.keystore.update(at, keyLeaf(e))
    } else if (e.kind === 'admit') this.asp.insert(e.leaf)
    else if (isOperation(e)) for (const o of e.outputs) this.state.insert(stateLeaf(o))
  }

  /**
   * Adds many events: inserts all their leaves, then hashes each level once. Gives the same
   * trees as applying them one by one.
   */
  extend(events: readonly WalletEvent[]): this {
    const keys: bigint[] = []
    const asp: bigint[] = []
    const state: bigint[] = []
    for (const e of events) {
      if (e.kind === 'key') {
        const at = this.#owners.get(e.owner)
        if (at === undefined) {
          this.#owners.set(e.owner, this.keystore.size + keys.length)
          keys.push(keyLeaf(e))
        } else if (at >= this.keystore.size) keys[at - this.keystore.size] = keyLeaf(e)
        else this.keystore.update(at, keyLeaf(e))
      } else if (e.kind === 'admit') asp.push(e.leaf)
      else if (isOperation(e)) for (const o of e.outputs) state.push(stateLeaf(o))
    }
    if (keys.length) this.keystore.insertMany(keys)
    if (asp.length) this.asp.insertMany(asp)
    if (state.length) this.state.insertMany(state)
    return this
  }
}

interface Cached {
  readonly trees: Trees
  readonly length: number
  readonly last: WalletEvent | undefined
}

const cache = new WeakMap<readonly WalletEvent[], Cached>()

/**
 * Trees of `log`, built once and reused while the log only grows: events appended since the
 * last call are added in a batch. Any other change to the array rebuilds them. The result
 * is shared: read it, never change it.
 */
export function treesOf(log: readonly WalletEvent[]): Trees {
  const hit = cache.get(log)
  if (hit && hit.length === log.length && hit.last === log[log.length - 1]) return hit.trees
  const grew = hit && hit.length < log.length && log[hit.length - 1] === hit.last
  const trees = grew ? hit.trees.extend(log.slice(hit.length)) : Trees.of(log)
  remember(log, trees)
  return trees
}

/** Records trees built elsewhere for `log`, such as by a replay that already checked them. */
export function remember(log: readonly WalletEvent[], trees: Trees): void {
  cache.set(log, { trees, length: log.length, last: log[log.length - 1] })
}

export const rootOf = (t: LeanIMT<bigint>): bigint => (t.size ? t.root : 0n)

export interface MerklePath {
  readonly index: number
  readonly depth: number
  readonly siblings: bigint[]
}

/** Membership path of `leaf`, padded with zeros to `max` siblings. */
export function merklePath(tree: LeanIMT<bigint>, leaf: bigint, max: number): MerklePath {
  const i = tree.indexOf(leaf)
  check(i >= 0, 'missing leaf')
  const { siblings, index } = tree.generateProof(i)
  check(siblings.length <= max, 'tree depth')
  const padding = Array<bigint>(max - siblings.length).fill(0n)
  return { index, depth: siblings.length, siblings: siblings.concat(padding) }
}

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

/** The same tree, to add to without changing the first. Copies the hashes instead of making them. */
function copyTree(tree: LeanIMT<bigint>): LeanIMT<bigint> {
  const copy = newTree()
  // The library has no other way but text. A test compares copies with trees built from nothing.
  const levels = (x: LeanIMT<bigint>) => x as unknown as { _nodes: bigint[][] }
  levels(copy)._nodes = levels(tree)._nodes.map((level) => [...level])
  return copy
}

/** Trees kept up to date one event at a time. A key rotation replaces its owner's leaf. */
export class Trees {
  readonly keystore: LeanIMT<bigint>
  readonly asp: LeanIMT<bigint>
  readonly state: LeanIMT<bigint>
  readonly #owners: Map<bigint, number>

  /** Empty trees, or a copy of others. */
  constructor(from?: Trees) {
    this.keystore = from ? copyTree(from.keystore) : newTree()
    this.asp = from ? copyTree(from.asp) : newTree()
    this.state = from ? copyTree(from.state) : newTree()
    this.#owners = new Map(from ? from.#owners : [])
  }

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

const fixed = new WeakSet<object>()

/** Whether an event is frozen with everything in it, so that what was worked out from it holds. */
function isFixed(x: object): boolean {
  if (fixed.has(x)) return true
  const inner = Object.values(x).filter((v): v is object => typeof v === 'object' && v !== null)
  const ok = Object.isFrozen(x) && inner.every(isFixed)
  if (ok) fixed.add(x)
  return ok
}

interface Kept<T> {
  readonly events: readonly WalletEvent[]
  readonly value: T
}

/**
 * What was worked out from the events a log starts with, so that a longer log carries on from
 * there. Only the very same frozen events count, so the result can't differ from starting over.
 * Nobody may change a value that is kept: add to a copy of it.
 */
export class PrefixCache<T> {
  readonly #kept = new WeakMap<WalletEvent, Kept<T>>()

  find(events: readonly WalletEvent[]): Kept<T> | undefined {
    const kept = events.length ? this.#kept.get(events[0]) : undefined
    return kept?.events.every((e, i) => e === events[i]) ? kept : undefined
  }

  /** Says whether it was kept. Events that could still change are not. */
  keep(events: readonly WalletEvent[], value: T): boolean {
    if (!events.length || !events.every(isFixed)) return false
    this.#kept.set(events[0], { events: [...events], value })
    return true
  }
}

/** Everything but the approvals, which come last and move whenever something new does. */
export const withoutAdmits = (log: readonly WalletEvent[]): WalletEvent[] =>
  log.filter((e) => e.kind !== 'admit')

const grown = new PrefixCache<Trees>()
/** Trees that several logs may use, so they are never added to. */
const shared = new WeakSet<Trees>()

/**
 * Trees of `log`, carried on from those of an earlier log that started with the same events and
 * approvals. Read them, never change them.
 */
export function sharedTrees(log: readonly WalletEvent[]): Trees {
  const events = withoutAdmits(log)
  const admits = log.filter((e) => e.kind === 'admit')
  const known = grown.find(events)
  const approved = known?.value.asp.leaves ?? []
  const starts = approved.every((leaf, i) => leaf === admits[i]?.leaf)
  let trees: Trees
  if (known && starts) {
    const rest = [...events.slice(known.events.length), ...admits.slice(approved.length)]
    if (!rest.length) return known.value
    trees = new Trees(known.value).extend(rest)
  } else trees = Trees.of(log)
  if (grown.keep(events, trees)) shared.add(trees)
  return trees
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
  const own = grew && !shared.has(hit.trees)
  const trees = own ? hit.trees.extend(log.slice(hit.length)) : sharedTrees(log)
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

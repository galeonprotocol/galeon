// SPDX-License-Identifier: GPL-3.0-or-later
// The three trees the circuits prove against, rebuilt from public events.
import { LeanIMT } from '@zk-kit/lean-imt'
import { check } from './errors.js'
import { type KeyEvent, type OutputLeaf, type WalletEvent, isOperation } from './events.js'
import { H, NOTE_TAG } from './field.js'

/** Maximum depths of the circuits' trees. */
export const DEPTH = Object.freeze({ keystore: 18, state: 22, asp: 18 })

export const stateLeaf = (o: Pick<OutputLeaf, 'cm' | 'time'>): bigint => H(NOTE_TAG, o.cm, o.time)
export const keyLeaf = (k: Pick<KeyEvent, 'owner' | 'nkh' | 'auth'>): bigint =>
  H(k.owner, k.nkh, k.auth)

const newTree = (): LeanIMT<bigint> => new LeanIMT<bigint>((a, b) => H(a, b))

/** Trees kept up to date one event at a time. A key rotation replaces its owner's leaf. */
export class Trees {
  readonly keystore = newTree()
  readonly asp = newTree()
  readonly state = newTree()
  readonly #owners = new Map<bigint, number>()

  static of(log: readonly WalletEvent[]): Trees {
    const t = new Trees()
    for (const e of log) t.apply(e)
    return t
  }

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

// SPDX-License-Identifier: GPL-3.0-or-later
// Event-by-event replay of a finalized vault history.
import type { VaultConfig } from './config.js'
import { check } from './errors.js'
import { type KeyEvent, type OperationEvent, type WalletEvent, isOperation } from './events.js'
import { field } from './field.js'
import type { CheckMode } from './progress.js'
import { digest } from './transcript.js'
import { Trees, rootOf } from './trees.js'

export interface ReplayState {
  readonly mode: CheckMode
  /** Kept up to date in `full` mode only; `final-state` builds them once at the end. */
  readonly trees: Trees
  readonly keys: Map<bigint, KeyEvent>
  readonly txs: Set<string>
  readonly spent: Set<bigint>
  readonly commitments: Set<bigint>
}

export const newReplay = (mode: CheckMode): ReplayState => ({
  mode,
  trees: new Trees(),
  keys: new Map(),
  txs: new Set(),
  spent: new Set(),
  commitments: new Set(),
})

/**
 * Replay state after `prefix`, rebuilt without the per-event checks. Only for a prefix
 * that an earlier run verified in the same mode.
 */
export function rebuildReplay(mode: CheckMode, prefix: readonly WalletEvent[]): ReplayState {
  const s = newReplay(mode)
  for (const e of prefix) {
    s.txs.add(`${e.tx}:${e.index}`)
    if (e.kind === 'key') s.keys.set(e.owner, e)
    if (!isOperation(e)) continue
    if (e.kind !== 'deposit') s.spent.add(e.nullifier)
    for (const out of e.outputs) s.commitments.add(out.cm)
  }
  if (mode === 'full') s.trees.extend(prefix)
  return s
}

/** Digest of a replay state, to check that a rebuilt state matches the one saved. */
export function replayDigest(s: ReplayState): string {
  const trees = s.mode === 'full' ? [s.trees.keystore, s.trees.asp, s.trees.state] : []
  return digest({
    mode: s.mode,
    trees: trees.map((t) => [t.size, rootOf(t)]),
    sizes: [s.keys.size, s.txs.size, s.spent.size, s.commitments.size],
  })
}

function checkPosition(c: VaultConfig, e: WalletEvent, prior: WalletEvent | undefined): void {
  const ok =
    e.final === true &&
    e.chain === c.chain &&
    e.vault === c.vault &&
    e.version === c.version &&
    Number.isSafeInteger(e.height) &&
    Number.isSafeInteger(e.index) &&
    e.index >= 0 &&
    /^[0-9a-f]{64}$/.test(e.tx) &&
    /^[0-9a-f]{64}$/.test(e.blockHash)
  check(ok, 'noncanonical event')
  if (prior) {
    const order = e.height > prior.height || (e.height === prior.height && e.index > prior.index)
    check(order, 'noncanonical event')
  }
}

/** Checks one event against the state before it, then adds it. */
export function replayEvent(
  c: VaultConfig,
  s: ReplayState,
  e: WalletEvent,
  prior: WalletEvent | undefined
): void {
  checkPosition(c, e, prior)
  const key = `${e.tx}:${e.index}`
  check(!s.txs.has(key), 'duplicate transaction')
  s.txs.add(key)
  if (e.kind === 'key') {
    const old = s.keys.get(e.owner)
    check(!old || (old.nkh === e.nkh && old.pub === e.pub), 'key replacement')
    s.keys.set(e.owner, e)
  } else if (isOperation(e)) replayOperation(c, e, s)
  else check(e.kind === 'receipt' || e.kind === 'admit', 'event kind')
  if (s.mode === 'full') s.trees.apply(e)
}

function replayOperation(c: VaultConfig, e: OperationEvent, s: ReplayState): void {
  const prior = s.mode === 'full' ? s.trees : null
  const known = expectedSignals(c, e, prior).map((x) => (x === null ? x : field(x)))
  // A vault's events carry no proof data, and only the final-state check can do without it.
  if (prior || e.publicSignals || e.context !== undefined) {
    check(e.publicSignals && e.context !== undefined, 'public signals')
    const signals = [...e.publicSignals]
    const expected = [...known, field(e.context)]
    const ok =
      signals.length === expected.length &&
      expected.every((x, i) => x === null || x.toString() === signals[i])
    check(ok, 'public signals')
  }
  if (e.kind !== 'deposit') {
    check(!s.spent.has(e.nullifier), 'duplicate attribution')
    s.spent.add(e.nullifier)
  }
  for (const out of e.outputs) {
    const ok = !s.commitments.has(out.cm) && out.leaf === s.commitments.size && out.time === e.time
    check(ok, 'leaf order')
    s.commitments.add(out.cm)
  }
}

const OUTPUTS = { deposit: 1, transact_1x1: 1, transact_1x5: 5 } as const

/**
 * Public signals the operation's proof must carry before its context, from the event and the
 * prior trees.
 * Without the prior trees the three roots are `null`: the final-state check covers them.
 */
function expectedSignals(
  c: VaultConfig,
  e: OperationEvent,
  prior: Trees | null
): (bigint | null)[] {
  const cms = e.outputs.map((o) => o.cm)
  const count = OUTPUTS[e.kind]
  check(count && cms.length === count && e.envelopes.length === count, 'output count')
  if (e.kind === 'deposit') {
    const account = (x: bigint): boolean => typeof x === 'bigint' && x >= 0n && x < 1n << 160n
    const ok = e.token === c.token && e.value > 0n && account(e.funder)
    check(ok, 'deposit intent')
    return [cms[0], e.token, e.value]
  }
  check(e.amountOut >= 0n, 'amount')
  const roots = prior ? [prior.state, prior.keystore, prior.asp].map(rootOf) : [null, null, null]
  return [e.nullifier, ...cms, ...roots, e.amountOut, e.amountOut ? c.token : 0n]
}

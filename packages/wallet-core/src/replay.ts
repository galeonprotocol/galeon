// SPDX-License-Identifier: GPL-3.0-or-later
// Event-by-event replay of a finalized vault history.
import type { VaultConfig } from './config.js'
import { check } from './errors.js'
import { type OperationEvent, type WalletEvent, isOperation, isSpend } from './events.js'
import { field } from './field.js'
import type { CheckMode } from './progress.js'
import { digest } from './transcript.js'
import { Trees, rootOf } from './trees.js'

export interface ReplayState {
  readonly mode: CheckMode
  /** Kept up to date in `full` mode only; `final-state` builds them once at the end. */
  readonly trees: Trees
  readonly txs: Set<string>
  readonly spent: Set<bigint>
  /** Leaves in the state tree so far. */
  leaves: number
}

export const newReplay = (mode: CheckMode): ReplayState => ({
  mode,
  trees: new Trees(),
  txs: new Set(),
  spent: new Set(),
  leaves: 0,
})

/**
 * Replay state after `prefix`, rebuilt without the per-event checks. Only for a prefix
 * that an earlier run verified in the same mode.
 */
export function rebuildReplay(mode: CheckMode, prefix: readonly WalletEvent[]): ReplayState {
  const s = newReplay(mode)
  for (const e of prefix) {
    s.txs.add(`${e.tx}:${e.index}`)
    if (e.kind === 'exit' || isSpend(e)) s.spent.add(e.nullifier)
    if (isOperation(e)) s.leaves += e.outputs.length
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
    sizes: [s.txs.size, s.spent.size, s.leaves],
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

/**
 * The final trees or the next proof's roots cover these. A key record that replaces another is
 * its owner's business: a wallet compares its own when it restores.
 */
const NOTHING_TO_CHECK = new Set<WalletEvent['kind']>(['key', 'receipt', 'admit'])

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
  if (isOperation(e)) replayOperation(c, e, s)
  else if (e.kind === 'exit') spendOnce(s, field(e.nullifier))
  else check(NOTHING_TO_CHECK.has(e.kind), 'event kind')
  if (s.mode === 'full') s.trees.apply(e)
}

function spendOnce(s: ReplayState, nullifier: bigint): void {
  check(!s.spent.has(nullifier), 'duplicate attribution')
  s.spent.add(nullifier)
}

function replayOperation(c: VaultConfig, e: OperationEvent, s: ReplayState): void {
  const prior = s.mode === 'full' ? s.trees : null
  // `field` refuses a number in any other form, such as bytes: a hash could still take it for the
  // same number, and a balance wouldn't.
  const known = expectedSignals(c, e, prior).map((x) =>
    x === null || Array.isArray(x) ? x : field(x as bigint)
  )
  // A vault's events carry no proof data, and only the final-state check can do without it.
  if (prior || e.publicSignals || e.context !== undefined) {
    check(e.publicSignals && e.context !== undefined, 'public signals')
    const signals = [...e.publicSignals]
    const expected = [...known, field(e.context)]
    const ok =
      signals.length === expected.length && expected.every((x, i) => matches(x, signals[i]))
    check(ok, 'public signals')
  }
  if (e.kind !== 'deposit') spendOnce(s, e.nullifier)
  // A repeated commitment is allowed: refusing it would stop every wallet over one odd payment.
  for (const out of e.outputs) {
    check(out.leaf === s.leaves && out.time === e.time, 'leaf order')
    s.leaves++
  }
}

/** One value, any of a few, or `null` for a value that something else checks. */
type Expected = bigint | readonly bigint[] | null

const matches = (x: Expected, signal: string): boolean =>
  x === null || (typeof x === 'bigint' ? [x] : x).some((y) => y.toString() === signal)

const OUTPUTS = { deposit: 1, transact_1x1: 1, transact_1x5: 5 } as const

/**
 * Public signals the operation's proof must carry before its context, from the event and the
 * prior trees.
 * Without the prior trees the three roots are `null`: the final-state check covers them.
 */
function expectedSignals(c: VaultConfig, e: OperationEvent, prior: Trees | null): Expected[] {
  const cms = e.outputs.map((o) => o.cm)
  const count = OUTPUTS[e.kind]
  check(count && cms.length === count && e.envelopes.length === count, 'output count')
  if (e.kind === 'deposit') {
    const account = (x: bigint): boolean => typeof x === 'bigint' && x >= 0n && x < 1n << 160n
    const ok = e.token === c.token && e.value >= 0n && account(e.funder)
    check(ok, 'deposit intent')
    return [cms[0], e.token, e.value]
  }
  check(e.amountOut >= 0n, 'amount')
  const roots = prior ? [prior.state, prior.keystore, prior.asp].map(rootOf) : [null, null, null]
  // With nothing paid out the token means nothing, and a proof can name either.
  return [e.nullifier, ...cms, ...roots, e.amountOut, e.amountOut ? c.token : [0n, c.token]]
}

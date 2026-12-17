// SPDX-License-Identifier: GPL-3.0-or-later
// Read-only replay of finalized public events.
import { type VaultConfig, vaultConfig } from './config.js'
import { check } from './errors.js'
import {
  type KeyEvent,
  type OperationEvent,
  type WalletEvent,
  isOperation,
  operations,
  spends,
} from './events.js'
import { field } from './field.js'
import { type Canonical, digest, same } from './transcript.js'
import { Trees, rootOf } from './trees.js'

/** Sizes and roots of the trees and a running hash of the spent set at the end of a range. */
export type Snapshot = {
  readonly height: number
  readonly roots: readonly (readonly [number, bigint])[]
  readonly count: number
  readonly running: string
}

export function snapshot(log: readonly WalletEvent[]): Snapshot {
  check(log.length > 0, 'incomplete range')
  const t = Trees.of(log)
  const spent = spends(log).map((e) => e.nullifier)
  return {
    height: log[log.length - 1].height,
    roots: [t.keystore, t.asp, t.state].map((x) => [x.size, rootOf(x)] as const),
    count: spent.length,
    running: spent.reduce((h, nf) => digest([h, nf]), '00'.repeat(32)),
  }
}

const deliveries = (log: readonly WalletEvent[]): Canonical =>
  operations(log).map((e) => [[...e.envelopes], e.kind === 'deposit' ? e.aspEnvelope : null])

/**
 * Accepts `log` only if a second source returned the same range with the same envelopes,
 * it ends at the trusted `checkpoint`, and the history replays.
 */
export function reconcile(
  config: VaultConfig,
  log: readonly WalletEvent[],
  mirror: readonly WalletEvent[],
  checkpoint: Snapshot
): void {
  check(Array.isArray(mirror) && mirror.length === log.length && log.length > 0, 'incomplete range')
  check(same(snapshot(log), checkpoint), 'snapshot mismatch')
  check(same(deliveries(log), deliveries(mirror)), 'envelope mismatch')
  validateHistory(config, log)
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

interface ReplayState {
  readonly trees: Trees
  readonly keys: Map<bigint, KeyEvent>
  readonly txs: Set<string>
  readonly spent: Set<bigint>
  readonly commitments: Set<bigint>
}

/**
 * Replays `log` and rejects anything a finalized vault history cannot contain. Envelope
 * contents are not read here: the scan sets aside envelopes it can't use.
 */
export function validateHistory(config: VaultConfig, log: readonly WalletEvent[]): void {
  const c = vaultConfig(config)
  const s: ReplayState = {
    trees: new Trees(),
    keys: new Map(),
    txs: new Set(),
    spent: new Set(),
    commitments: new Set(),
  }
  log.forEach((e, i) => {
    checkPosition(c, e, log[i - 1])
    const key = `${e.tx}:${e.index}`
    check(!s.txs.has(key), 'duplicate transaction')
    s.txs.add(key)
    if (e.kind === 'key') {
      const old = s.keys.get(e.owner)
      check(!old || (old.nkh === e.nkh && old.pub === e.pub), 'key replacement')
      s.keys.set(e.owner, e)
    } else if (isOperation(e)) replayOperation(c, e, s)
    else check(e.kind === 'receipt' || e.kind === 'admit', 'event kind')
    s.trees.apply(e)
  })
}

function replayOperation(c: VaultConfig, e: OperationEvent, s: ReplayState): void {
  const signals = expectedSignals(c, e, s.trees).map((x) => field(x).toString())
  check(same(signals, [...e.publicSignals]), 'public signals')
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

/** Public signals the operation's proof must carry, from the event and the prior trees. */
function expectedSignals(c: VaultConfig, e: OperationEvent, prior: Trees): bigint[] {
  const cms = e.outputs.map((o) => o.cm)
  const count = OUTPUTS[e.kind]
  check(count && cms.length === count && e.envelopes.length === count, 'output count')
  if (e.kind === 'deposit') {
    const account = (x: bigint): boolean => typeof x === 'bigint' && x >= 0n && x < 1n << 160n
    const ok = e.token === c.token && e.value > 0n && account(e.depositor) && account(e.funder)
    check(ok, 'deposit intent')
    return [cms[0], e.token, e.value, e.context]
  }
  check(e.amountOut >= 0n, 'amount')
  const roots = [prior.state, prior.keystore, prior.asp].map(rootOf)
  return [e.nullifier, ...cms, ...roots, e.amountOut, e.amountOut ? c.token : 0n, e.context]
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Read-only replay of finalized public events.
import { type VaultConfig, vaultConfig } from './config.js'
import { WalletError, check } from './errors.js'
import { type WalletEvent, operations, spentNullifiers } from './events.js'
import { type VaultState, checkFinalState, spentHash } from './final-state.js'
import {
  type CheckMode,
  type ProgressStore,
  type RestoreProgress,
  chainEvent,
  prefixStart,
} from './progress.js'
import { type ReplayState, newReplay, rebuildReplay, replayDigest, replayEvent } from './replay.js'
import { type Canonical, same } from './transcript.js'
import { PrefixCache, Trees, rootOf, sharedTrees } from './trees.js'

/** Sizes and roots of the trees and a running hash of the spent set at the end of a range. */
export type Snapshot = {
  readonly height: number
  readonly roots: readonly (readonly [number, bigint])[]
  readonly count: number
  readonly running: string
}

export function snapshot(log: readonly WalletEvent[]): Snapshot {
  check(log.length > 0, 'incomplete range')
  return snapshotOf(Trees.of(log), log)
}

function snapshotOf(t: Trees, log: readonly WalletEvent[]): Snapshot {
  const { count, running } = spentHash(spentNullifiers(log))
  return {
    height: log[log.length - 1].height,
    roots: [t.keystore, t.asp, t.state].map((x) => [x.size, rootOf(x)] as const),
    count,
    running,
  }
}

const deliveries = (log: readonly WalletEvent[]): Canonical =>
  operations(log).map((e) => [[...e.envelopes], e.kind === 'deposit' ? e.aspEnvelope : null])

const COMPARED = new Set<WalletEvent['kind']>(['deposit', 'receipt', 'key'])

/**
 * Names (`tx:index`) of the deposits, receipts and registered keys that the two sources do not
 * report identically.
 */
function disputes(log: readonly WalletEvent[], mirror: readonly WalletEvent[]): Set<string> {
  const out = new Set<string>()
  log.forEach((e, i) => {
    if (!COMPARED.has(e.kind)) return
    let agree = false
    try {
      agree = same(e as unknown as Canonical, mirror[i] as unknown as Canonical)
    } catch (err) {
      if (!(err instanceof WalletError)) throw err
    }
    if (!agree) out.add(`${e.tx}:${e.index}`)
  })
  return out
}

export interface VerifyOptions {
  /**
   * `final-state` (default) checks every field of each event but the roots in past proofs,
   * then rebuilds the trees once and compares their roots and sizes and both running hashes
   * with `finalState`. `full` instead rechecks the roots in every past proof's public
   * signals; it is kept for debugging and for comparing the two.
   */
  readonly mode?: CheckMode
  /** Values read from the vault at the end of the range. Required in `final-state` mode. */
  readonly finalState?: VaultState
  /**
   * Saves verified progress and resumes from it. Progress is trusted like the wallet's own
   * storage: keep it where the wallet keeps its other data.
   */
  readonly progress?: ProgressStore
  /** Events between saves. Defaults to 1000. */
  readonly every?: number
}

export interface Verified {
  /** Trees at the end of the log. Other logs may share them: read them, never change them. */
  readonly trees: Trees
  /** Index of the first event this run checked: 0 unless it resumed. */
  readonly resumedFrom: number
}

/**
 * Replays `log` and rejects anything a finalized vault history cannot contain. Envelope
 * contents are not read here: the scan sets aside envelopes it can't use.
 */
export function validateHistory(config: VaultConfig, log: readonly WalletEvent[]): Trees {
  const c = vaultConfig(config)
  const s = newReplay('full')
  log.forEach((e, i) => replayEvent(c, s, e, log[i - 1]))
  return s.trees
}

const replayed = new PrefixCache<{ readonly config: VaultConfig; readonly state: ReplayState }>()

const copyOf = (s: ReplayState): ReplayState => ({
  ...s,
  txs: new Set(s.txs),
  spent: new Set(s.spent),
})

/**
 * Checks every event for the final-state check. Events that an earlier check of the same vault went
 * through in the same order aren't gone through again. The approvals at the end always are, because
 * they move when something new comes before them.
 */
function replayOnce(c: VaultConfig, log: readonly WalletEvent[]): void {
  let end = log.length
  while (end > 0 && log[end - 1].kind === 'admit') end--
  const events = log.slice(0, end)
  const found = replayed.find(events)
  const known = found && same({ ...found.value.config }, { ...c }) ? found : undefined
  const start = known?.events.length ?? 0
  let s = known ? known.value.state : newReplay('final-state')
  const replay = (from: number, to: number): void => {
    if (from === to) return
    s = copyOf(s)
    for (let i = from; i < to; i++) replayEvent(c, s, log[i], log[i - 1])
  }
  replay(start, end)
  if (start < end) replayed.keep(events, { config: c, state: s })
  replay(end, log.length)
}

/** Checks the history, by default against the vault's final state, saving progress as it goes. */
export async function verifyHistory(
  config: VaultConfig,
  log: readonly WalletEvent[],
  options: VerifyOptions = {}
): Promise<Verified> {
  const c = vaultConfig(config)
  const mode = options.mode ?? 'final-state'
  check(mode === 'full' || mode === 'final-state', 'check mode')
  check(mode === 'full' || options.finalState, 'final state')
  const store = options.progress
  if (mode === 'final-state' && !store) {
    replayOnce(c, log)
    const trees = sharedTrees(log)
    checkFinalState(trees, log, options.finalState as VaultState)
    return { trees, resumedFrom: 0 }
  }
  const every = Math.max(1, Math.floor(options.every ?? 1000))
  const { s, start, ...resumed } = await resume(c, log, mode, store)
  let prefix = store ? resumed.prefix : null
  for (let i = start; i < log.length; i++) {
    replayEvent(c, s, log[i], log[i - 1])
    if (prefix === null) continue
    // An event the transcript can't encode is still checked; progress is just not saved.
    prefix = tolerant(() => chainEvent(prefix as string, log[i]))
    if (prefix !== null && store && ((i + 1) % every === 0 || i === log.length - 1)) {
      await store.save({ mode, index: i, prefix, state: replayDigest(s) })
    }
  }
  if (mode === 'full') return { trees: s.trees, resumedFrom: start }
  const trees = sharedTrees(log)
  checkFinalState(trees, log, options.finalState as VaultState)
  return { trees, resumedFrom: start }
}

function tolerant(fn: () => string): string | null {
  try {
    return fn()
  } catch (err) {
    if (err instanceof WalletError) return null
    throw err
  }
}

interface Resumed {
  readonly s: ReplayState
  readonly start: number
  readonly prefix: string
}

/** Saved progress if it covers a prefix of `log` in the same mode, else a fresh start. */
async function resume(
  c: VaultConfig,
  log: readonly WalletEvent[],
  mode: CheckMode,
  store: ProgressStore | undefined
): Promise<Resumed> {
  const fresh = { s: newReplay(mode), start: 0, prefix: prefixStart(c) }
  const p: RestoreProgress | null = store ? await store.load() : null
  const usable = p !== null && p.mode === mode && Number.isSafeInteger(p.index) && p.index >= 0
  if (!usable || p.index >= log.length) return fresh
  let prefix: string | null = fresh.prefix
  for (let i = 0; i <= p.index && prefix !== null; i++) {
    prefix = tolerant(() => chainEvent(prefix as string, log[i]))
  }
  if (prefix === null || prefix !== p.prefix) return fresh
  const s = rebuildReplay(mode, log.slice(0, p.index + 1))
  if (replayDigest(s) !== p.state) return fresh
  return { s, start: p.index + 1, prefix }
}

export interface Reconciled extends Verified {
  /** Names (`tx:index`) of deposits, receipts and registered keys the sources disagree on. */
  readonly disputed: ReadonlySet<string>
}

/**
 * Accepts `log` only if a second source returned the same range with the same envelopes,
 * the history replays, and it ends at the trusted `checkpoint`. Deposits, receipts and registered
 * keys the sources report differently are returned in `disputed`.
 */
export async function reconcile(
  config: VaultConfig,
  log: readonly WalletEvent[],
  mirror: readonly WalletEvent[],
  checkpoint: Snapshot,
  options: VerifyOptions = {}
): Promise<Reconciled> {
  check(Array.isArray(mirror) && mirror.length === log.length && log.length > 0, 'incomplete range')
  check(same(deliveries(log), deliveries(mirror)), 'envelope mismatch')
  const verified = await verifyHistory(config, log, options)
  check(same(snapshotOf(verified.trees, log), checkpoint), 'snapshot mismatch')
  return { ...verified, disputed: disputes(log, mirror) }
}

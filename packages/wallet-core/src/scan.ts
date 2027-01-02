// SPDX-License-Identifier: GPL-3.0-or-later
// Finds a wallet's notes. One envelope never stops a scan: those it can't use are set aside.
import {
  type OpenJob,
  type Role,
  checkHeader,
  checkViewingKey,
  decodeNote,
  envelopeJob,
  lineageReasonOf,
} from './envelope.js'
import { WalletError, check } from './errors.js'
import { type OperationEvent, type WalletEvent, operations, spentNullifiers } from './events.js'
import type { WalletKeys } from './keys.js'
import { H } from './field.js'
import { type Note, NO_SOURCE, nullifier, precommitment, sameSource } from './notes.js'
import { type EnvelopeOpener, checkOpener, localOpener } from './opener.js'
import { type HistoryIndex, eventKey, historyReason, indexHistory } from './history-index.js'
import { type Canonical, digest } from './transcript.js'
import { PrefixCache, withoutAdmits } from './trees.js'
import { fastestX25519 } from './x25519.js'

/** Where an envelope sits: its event and output slot. */
export interface EnvelopeAt {
  readonly height: number
  readonly tx: string
  readonly index: number
  readonly slot: number
}

/**
 * Whether a note's history checks out against public events. For the owner's own deposits
 * and change it covers the deposit, the source and the change links. For a note received
 * from someone else it covers only that its origin deposit exists. An unverified note opens
 * its commitment and can be spent, but must never support a proof of source.
 */
export type Provenance =
  { readonly verified: true } | { readonly verified: false; readonly reason: string }

export interface FoundNote {
  readonly note: Note
  /** The note's commitment, which the scan checked against its output. */
  readonly commitment: bigint
  readonly at: EnvelopeAt
  readonly provenance: Provenance
  /**
   * True if this note, or the note its change chain starts from, came from someone else:
   * a transfer from another owner, or a deposit none of the wallet's accounts funded.
   */
  readonly received: boolean
  /**
   * True if it came out of spending another of the wallet's notes in the same event. The note's
   * own `parent` proves nothing, because whoever pays writes it.
   */
  readonly change: boolean
  /** Value of the note its change chain starts from: its own, unless it is change. */
  readonly startValue: bigint
}

/** An envelope the wallet can't use. The reason is a fixed code and holds no contents. */
export interface SetAsideEnvelope {
  readonly at: EnvelopeAt
  readonly reason: string
  /**
   * True if it opened with this wallet's key, so someone meant it for this person. Otherwise
   * nobody can say who it was for.
   */
  readonly mine: boolean
}

export interface ScanResult {
  /** Spendable notes, verified or not, in event order. */
  readonly found: readonly FoundNote[]
  readonly notes: readonly Note[]
  readonly setAside: readonly SetAsideEnvelope[]
}

type Outcome =
  | { readonly kind: 'foreign' }
  | { readonly kind: 'set aside'; readonly reason: string }
  | {
      readonly kind: 'note'
      readonly note: Note
      readonly provenance: Provenance
      readonly received: boolean
    }

/** Reasons an envelope's contents can raise. Any other error is thrown, not set aside. */
const ENVELOPE_REASONS = new Set([
  'length',
  'envelope version',
  'envelope kem',
  'noncanonical field',
])

/** What a scan compares envelopes against. */
interface ScanContext {
  readonly index: HistoryIndex
  readonly keys: WalletKeys
  /** Accounts whose deposits count as the wallet's own. */
  readonly own: ReadonlySet<bigint>
  readonly disputed: ReadonlySet<string>
}

/**
 * A note is received unless it is change, or a deposit one of the wallet's own accounts
 * funded. A received note starts a new history: it cannot claim a source.
 */
function isReceived(cx: ScanContext, e: OperationEvent, note: Note): boolean {
  if (e.kind === 'deposit') return !cx.own.has(e.funder)
  return note.parent === 0n
}

/** A deposit, or the receipt it names as its source, that the two sources disagree on. */
const disputedDeposit = (cx: ScanContext, e: OperationEvent, note: Note): boolean =>
  e.kind === 'deposit' &&
  (cx.disputed.has(eventKey(e)) ||
    (!sameSource(note.source, NO_SOURCE) && cx.disputed.has(eventKey(note.source))))

const roleOf = (e: OperationEvent): Role => (e.kind === 'deposit' ? 'deposit' : 'transfer')

/** Labels an envelope from its plaintext. `pt` is `null` when it was not for this key. */
function classify(
  cx: ScanContext,
  e: OperationEvent,
  slot: number,
  pt: Uint8Array | null
): Outcome {
  const { keys } = cx
  const role = roleOf(e)
  if (!pt) return { kind: 'foreign' }
  const note = decodeNote(pt, keys.owner)
  const pre = precommitment(note)
  if (H(pre, note.label) !== e.outputs[slot].cm)
    return { kind: 'set aside', reason: 'note opening' }
  if (note.token !== keys.config.token) return { kind: 'set aside', reason: 'token' }
  if (disputedDeposit(cx, e, note)) return { kind: 'set aside', reason: 'sources disagree' }
  const received = isReceived(cx, e, note)
  const claimsSource = received && !sameSource(note.source, NO_SOURCE)
  const reason =
    lineageReasonOf(keys.config, note, role, () => pre) ??
    (claimsSource ? 'source' : historyReason(cx.index, note))
  const provenance: Provenance = reason ? { verified: false, reason } : { verified: true }
  return { kind: 'note', note, provenance, received }
}

/** Runs `fn`, turning the envelope-content reasons into a set-aside outcome. */
function settle<T>(fn: () => T): T | { readonly kind: 'set aside'; readonly reason: string } {
  try {
    return fn()
  } catch (err) {
    if (err instanceof WalletError && ENVELOPE_REASONS.has(err.reason)) {
      return { kind: 'set aside', reason: err.reason }
    }
    throw err
  }
}

export interface ScanOptions {
  /**
   * Other accounts the caller controls, such as the account it deposits from. Deposits
   * these accounts or the owner address funded count as the wallet's own.
   */
  readonly accounts?: readonly bigint[]
  /**
   * Opens the envelopes. Defaults to this thread, with WebAssembly X25519 where it loads
   * and pure JS otherwise. Pass a {@link workerOpener} to split the work across workers.
   * The scan first runs a test open through it ({@link checkOpener}).
   */
  readonly opener?: EnvelopeOpener
  /** Keys (`tx:index`) of events the sources disagree on, from `reconcile`. */
  readonly disputed?: ReadonlySet<string>
}

export async function defaultOpener(): Promise<EnvelopeOpener> {
  return localOpener(await fastestX25519())
}

type SetAside = { readonly kind: 'set aside'; readonly reason: string }

interface Pending {
  readonly e: OperationEvent
  readonly slot: number
  /** Index into the open jobs, or the reason the header was set aside. */
  readonly job: number | SetAside
}

/** An envelope's plaintext, `null` if it was not for this key, or why its header was set aside. */
interface Opened extends Omit<Pending, 'job'> {
  readonly result: { readonly kind: 'opened'; readonly pt: Uint8Array | null } | SetAside
}

/** What a scan worked out from public events and one wallet's key. */
interface Scanned {
  readonly index: HistoryIndex
  readonly opened: readonly Opened[]
}

/** In memory only, like the keys, and gone with them. */
const scanned = new WeakMap<WalletKeys, PrefixCache<Scanned>>()
/** What came out of it, for a scan without other accounts or a second source. */
const results = new WeakMap<Scanned, ScanResult>()
/** By commitment, because the same notes are summed up again and again. */
const nullifiers = new WeakMap<WalletKeys, Map<bigint, bigint>>()

/** Checks every header and lists the envelopes to open, in event order. */
function collect(keys: WalletKeys, log: readonly WalletEvent[]) {
  const pending: Pending[] = []
  const jobs: OpenJob[] = []
  for (const e of operations(log)) {
    for (let slot = 0; slot < e.outputs.length; slot++) {
      const target = { role: roleOf(e), slot, commitment: e.outputs[slot].cm }
      const job = settle(() => {
        const wire = e.envelopes[slot]
        checkHeader(wire)
        return jobs.push(envelopeJob(keys.config, wire, target)) - 1
      })
      pending.push({ e, slot, job })
    }
  }
  return { pending, jobs }
}

function joined<T>(
  before: ReadonlyMap<string, readonly T[]>,
  more: ReadonlyMap<string, readonly T[]>
): ReadonlyMap<string, readonly T[]> {
  const all = new Map(before)
  for (const [key, list] of more) all.set(key, [...(all.get(key) ?? []), ...list])
  return all
}

/** Opens the envelopes of `log` with an opener that passed its test. */
async function openLog(
  keys: WalletKeys,
  log: readonly WalletEvent[],
  given?: EnvelopeOpener
): Promise<Opened[]> {
  const { pending, jobs } = collect(keys, log)
  const opener = given ?? (await defaultOpener())
  await checkOpener(opener, keys.view)
  const opened = await opener.openAll(keys.view, jobs)
  check(opened.length === jobs.length, 'opener')
  return pending.map(({ e, slot, job }) => ({
    ...{ e, slot },
    result: typeof job === 'number' ? { kind: 'opened', pt: opened[job] } : job,
  }))
}

/**
 * Opens and indexes what this wallet hasn't yet. With an opener of the caller's own nothing is kept,
 * because only that opener can answer for what it opened.
 */
async function openOnce(
  keys: WalletKeys,
  log: readonly WalletEvent[],
  given?: EnvelopeOpener
): Promise<Scanned> {
  if (given) return { index: indexHistory(keys, log), opened: await openLog(keys, log, given) }
  const cache = scanned.get(keys) ?? new PrefixCache<Scanned>()
  scanned.set(keys, cache)
  const events = withoutAdmits(log)
  const known = cache.find(events)
  const rest = events.slice(known?.events.length ?? 0)
  if (known && !rest.length) return known.value
  const [index, opened] = [indexHistory(keys, rest), await openLog(keys, rest)]
  const before = known?.value
  const all = before
    ? {
        index: {
          deposits: joined(before.index.deposits, index.deposits),
          receipts: joined(before.index.receipts, index.receipts),
        },
        opened: [...before.opened, ...opened],
      }
    : { index, opened }
  cache.keep(events, all)
  return all
}

/**
 * Opens every envelope addressed to `keys`. Envelopes for other keys are skipped silently. Those
 * that an earlier scan with these keys opened aren't opened again, if their events are frozen.
 */
export async function scan(
  keys: WalletKeys,
  log: readonly WalletEvent[],
  options: ScanOptions = {}
): Promise<ScanResult> {
  const own = new Set([keys.owner, ...(options.accounts ?? [])])
  const disputed = options.disputed ?? new Set<string>()
  await checkViewingKey(keys.view)
  const work = await openOnce(keys, log, options.opener)
  const plain = own.size === 1 && !disputed.size
  const before = plain && results.get(work)
  if (before) return before
  const { index, opened } = work
  const cx: ScanContext = { index, keys, own, disputed }
  const found: FoundNote[] = []
  const setAside: SetAsideEnvelope[] = []
  const byCommitment = new Map<bigint, FoundNote>()
  const nk = keys.nk
  for (const { e, slot, result } of opened) {
    const at = { height: e.height, tx: e.tx, index: e.index, slot }
    const mine = result.kind === 'opened'
    const out = mine ? settle(() => classify(cx, e, slot, result.pt)) : result
    if (out.kind === 'set aside') setAside.push({ at, reason: out.reason, mine })
    if (out.kind !== 'note') continue
    const cm = e.outputs[slot].cm
    // Both have the same nullifier, so the second can never be spent and must not count.
    if (byCommitment.has(cm)) {
      setAside.push({ at, reason: 'repeated note', mine })
      continue
    }
    const f = { note: out.note, commitment: cm, at, ...linked(out, e, byCommitment, nk) }
    found.push(f)
    byCommitment.set(cm, f)
  }
  const result = { found, notes: found.map((f) => f.note), setAside }
  if (plain) results.set(work, result)
  return result
}

/**
 * Change is verified only if it spends a verified note of this wallet in the same event and
 * keeps that note's source. It is received if the note it spends was.
 */
function linked(
  out: { readonly note: Note; readonly provenance: Provenance; readonly received: boolean },
  e: OperationEvent,
  byCommitment: ReadonlyMap<bigint, FoundNote>,
  nk: bigint
): Omit<FoundNote, 'note' | 'commitment' | 'at'> {
  const { note, provenance, received } = out
  const start = { change: false, startValue: note.value }
  if (note.parent === 0n) return { provenance, received, ...start }
  const parent = byCommitment.get(note.parent)
  const spendsParent = e.kind !== 'deposit' && e.nullifier === nullifier(nk, note.parent)
  if (!parent || !spendsParent) {
    const reason = provenance.verified ? unverified('parent') : provenance
    return { provenance: reason, received: true, ...start }
  }
  const chain = { received: parent.received, change: true, startValue: parent.startValue }
  if (!provenance.verified) return { provenance, ...chain }
  if (!sameSource(note.source, parent.note.source)) {
    return { provenance: unverified('source'), ...chain }
  }
  return { provenance: parent.provenance, ...chain }
}

const unverified = (reason: string): Provenance => ({ verified: false, reason })

/**
 * Returns the note only if it may support a proof of source: its history is verified and
 * it is the owner's own deposit or change of one. Anything that builds a proof of source
 * must call this first. Unverified and received notes can be spent but never support one.
 */
export function requireSourceProvable(f: FoundNote): Note {
  check(f.provenance.verified, 'unverified provenance')
  check(!f.received, 'received note')
  return f.note
}

export interface NoteRow {
  readonly commitment: bigint
  readonly nullifier: bigint
  readonly spent: boolean
  readonly note: Note
  readonly provenance: Provenance
}

export interface WalletSummary {
  readonly rows: readonly NoteRow[]
  /** Sum of unspent note values, verified or not. Set-aside envelopes never count. */
  readonly balance: bigint
  /** Nullifiers of this wallet's notes that appear in the log. */
  readonly spent: ReadonlySet<bigint>
  readonly rotation: number
  /** Digest of the notes, to compare two restores without exposing them. */
  readonly noteDigest: string
}

const transcriptOf = (n: Note): Canonical => ({ ...n, source: { ...n.source } })

export function summarize(
  keys: WalletKeys,
  log: readonly WalletEvent[],
  found: readonly FoundNote[]
): WalletSummary {
  const published = new Set(spentNullifiers(log))
  const nk = keys.nk
  const known = nullifiers.get(keys) ?? new Map<bigint, bigint>()
  nullifiers.set(keys, known)
  const rows = found.map(({ note, commitment, provenance }) => {
    const nf = known.get(commitment) ?? nullifier(nk, commitment)
    known.set(commitment, nf)
    return { commitment, nullifier: nf, spent: published.has(nf), note, provenance }
  })
  const balance = rows.reduce((sum, r) => (r.spent ? sum : sum + r.note.value), 0n)
  const spent = new Set(rows.filter((r) => r.spent).map((r) => r.nullifier))
  const noteDigest = digest(found.map((f) => transcriptOf(f.note)))
  return { rows, balance, spent, rotation: keys.rotation, noteDigest }
}

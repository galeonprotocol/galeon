// SPDX-License-Identifier: GPL-3.0-or-later
// Finds a wallet's notes. One envelope never stops a scan: those it can't use are set aside.
import { depositId } from './config.js'
import {
  type Role,
  checkHeader,
  checkViewingKey,
  decodeNote,
  decryptEnvelope,
  lineageReason,
} from './envelope.js'
import { WalletError, check } from './errors.js'
import {
  type DepositEvent,
  type OperationEvent,
  type ReceiptEvent,
  type WalletEvent,
  operations,
  spends,
} from './events.js'
import type { WalletKeys } from './keys.js'
import { type Note, NO_SOURCE, commitment, nullifier, sameSource } from './notes.js'
import { type Canonical, digest } from './transcript.js'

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
  | { readonly verified: true }
  | { readonly verified: false; readonly reason: string }

export interface FoundNote {
  readonly note: Note
  readonly at: EnvelopeAt
  readonly provenance: Provenance
  /**
   * True if this note, or the note its change chain starts from, came from someone else:
   * a transfer from another owner, or a deposit none of the wallet's accounts submitted.
   */
  readonly received: boolean
}

/** An envelope the wallet can't use. The reason is a fixed code and holds no contents. */
export interface SetAsideEnvelope {
  readonly at: EnvelopeAt
  readonly reason: string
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
const ENVELOPE_REASONS = new Set(['length', 'version', 'noncanonical field'])

/** Checks that a note's claimed deposit and source match public events. */
function historyReason(log: readonly WalletEvent[], keys: WalletKeys, n: Note): string | null {
  const c = keys.config
  const deposits = log.filter((x): x is DepositEvent => x.kind === 'deposit')
  const dep = deposits.filter((x) => x.outputs[0] && depositId(c, x.outputs[0].cm) === n.id)
  if (dep.length !== 1) return 'origin'
  if (sameSource(n.source, NO_SOURCE)) return null
  const receipts = log.filter((x): x is ReceiptEvent => x.kind === 'receipt')
  const source = receipts.filter((x) => sameSource(x, n.source))
  if (source.length !== 1) return 'source'
  const [r, d] = [source[0], dep[0]]
  const ok = r.height < d.height && r.to === d.funder && r.token === n.token && r.amount === d.value
  return ok ? null : 'receipt mismatch'
}

/** What a scan compares envelopes against. */
interface ScanContext {
  readonly log: readonly WalletEvent[]
  readonly keys: WalletKeys
  /** Accounts whose deposits count as the wallet's own. */
  readonly own: ReadonlySet<bigint>
}

/**
 * A note is received unless it is change, or a deposit one of the wallet's own accounts
 * submitted. A received note starts a new history: it cannot claim a source.
 */
function isReceived(cx: ScanContext, e: OperationEvent, note: Note): boolean {
  if (e.kind === 'deposit') return !cx.own.has(e.depositor)
  return note.parent === 0n
}

async function classify(cx: ScanContext, e: OperationEvent, slot: number): Promise<Outcome> {
  const { keys } = cx
  const role: Role = e.kind === 'deposit' ? 'deposit' : 'transfer'
  const cm = e.outputs[slot].cm
  const wire = e.envelopes[slot]
  try {
    checkHeader(wire)
    const pt = await decryptEnvelope(keys.config, wire, keys.view, { role, slot, commitment: cm })
    if (!pt) return { kind: 'foreign' }
    const note = decodeNote(pt, keys.owner)
    if (commitment(note) !== cm) return { kind: 'set aside', reason: 'note opening' }
    if (note.token !== keys.config.token) return { kind: 'set aside', reason: 'token' }
    const received = isReceived(cx, e, note)
    const claimsSource = received && !sameSource(note.source, NO_SOURCE)
    const reason =
      lineageReason(keys.config, note, role) ??
      (claimsSource ? 'source' : historyReason(cx.log, keys, note))
    const provenance: Provenance = reason ? { verified: false, reason } : { verified: true }
    return { kind: 'note', note, provenance, received }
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
   * these accounts or the owner address submitted count as the wallet's own.
   */
  readonly accounts?: readonly bigint[]
}

/** Opens every envelope addressed to `keys`. Envelopes for other keys are skipped silently. */
export async function scan(
  keys: WalletKeys,
  log: readonly WalletEvent[],
  options: ScanOptions = {}
): Promise<ScanResult> {
  const cx = { log, keys, own: new Set([keys.owner, ...(options.accounts ?? [])]) }
  const found: FoundNote[] = []
  const setAside: SetAsideEnvelope[] = []
  const byCommitment = new Map<bigint, FoundNote>()
  const nk = keys.nk
  await checkViewingKey(keys.view)
  for (const e of operations(log)) {
    for (let slot = 0; slot < e.outputs.length; slot++) {
      const at = { height: e.height, tx: e.tx, index: e.index, slot }
      const out = await classify(cx, e, slot)
      if (out.kind === 'set aside') setAside.push({ at, reason: out.reason })
      if (out.kind !== 'note') continue
      const f = { note: out.note, at, ...linked(out, e, byCommitment, nk) }
      found.push(f)
      byCommitment.set(e.outputs[slot].cm, f)
    }
  }
  return { found, notes: found.map((f) => f.note), setAside }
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
): Pick<FoundNote, 'provenance' | 'received'> {
  const { note, provenance, received } = out
  if (note.parent === 0n) return { provenance, received }
  const parent = byCommitment.get(note.parent)
  const spendsParent = e.kind !== 'deposit' && e.nullifier === nullifier(nk, note.parent)
  const chained = parent && spendsParent ? parent.received : true
  if (!provenance.verified) return { provenance, received: chained }
  if (!parent || !spendsParent) return { provenance: unverified('parent'), received: chained }
  if (!sameSource(note.source, parent.note.source)) {
    return { provenance: unverified('source'), received: chained }
  }
  return { provenance: parent.provenance, received: chained }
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
  const published = new Set(spends(log).map((e) => e.nullifier))
  const nk = keys.nk
  const rows = found.map(({ note, provenance }) => {
    const cm = commitment(note)
    const nf = nullifier(nk, cm)
    return { commitment: cm, nullifier: nf, spent: published.has(nf), note, provenance }
  })
  const balance = rows.reduce((sum, r) => (r.spent ? sum : sum + r.note.value), 0n)
  const spent = new Set(rows.filter((r) => r.spent).map((r) => r.nullifier))
  const noteDigest = digest(found.map((f) => transcriptOf(f.note)))
  return { rows, balance, spent, rotation: keys.rotation, noteDigest }
}

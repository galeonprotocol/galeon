// SPDX-License-Identifier: GPL-3.0-or-later
import { WalletError, check } from './errors.js'
import { depositId } from './config.js'
import { open } from './envelope.js'
import {
  type DepositEvent,
  type ReceiptEvent,
  type WalletEvent,
  operations,
  spends,
} from './events.js'
import type { WalletKeys } from './keys.js'
import { type Note, NO_SOURCE, commitment, nullifier, sameSource } from './notes.js'
import { type Canonical, digest } from './transcript.js'

function only<T>(items: T[], reason: string): T {
  check(items.length === 1, reason)
  return items[0]
}

/** Checks that a note's claimed source funded the deposit it descends from. */
function checkLineage(log: readonly WalletEvent[], keys: WalletKeys, n: Note): void {
  const c = keys.config
  const deposits = log.filter((x): x is DepositEvent => x.kind === 'deposit')
  const dep = only(
    deposits.filter((x) => depositId(c, x.outputs[0].cm) === n.id),
    'origin'
  )
  if (sameSource(n.source, NO_SOURCE)) return
  const receipts = log.filter((x): x is ReceiptEvent => x.kind === 'receipt')
  const source = only(
    receipts.filter((x) => sameSource(x, n.source)),
    'source'
  )
  const ok =
    source.height < dep.height &&
    source.to === dep.funder &&
    source.token === n.token &&
    source.amount === dep.value
  check(ok, 'receipt mismatch')
}

/** Opens every envelope addressed to `keys` and checks each note's lineage. */
export async function scan(keys: WalletKeys, log: readonly WalletEvent[]): Promise<Note[]> {
  const notes: Note[] = []
  for (const e of operations(log)) {
    const role = e.kind === 'deposit' ? 'deposit' : 'transfer'
    for (const [slot, out] of e.outputs.entries()) {
      let n: Note
      try {
        n = await open(keys.config, e.envelopes[slot], keys, { role, slot, commitment: out.cm })
      } catch (err) {
        if (err instanceof WalletError && err.reason === 'authentication') continue
        throw err
      }
      checkLineage(log, keys, n)
      notes.push(n)
    }
  }
  return notes
}

export interface NoteRow {
  readonly commitment: bigint
  readonly nullifier: bigint
  readonly spent: boolean
  readonly note: Note
}

export interface WalletSummary {
  readonly rows: readonly NoteRow[]
  /** Sum of unspent note values. */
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
  notes: readonly Note[]
): WalletSummary {
  const published = new Set(spends(log).map((e) => e.nullifier))
  const nk = keys.nk
  const rows = notes.map((note) => {
    const cm = commitment(note)
    const nf = nullifier(nk, cm)
    return { commitment: cm, nullifier: nf, spent: published.has(nf), note }
  })
  const balance = rows.reduce((sum, r) => (r.spent ? sum : sum + r.note.value), 0n)
  const spent = new Set(rows.filter((r) => r.spent).map((r) => r.nullifier))
  const noteDigest = digest(notes.map(transcriptOf))
  return { rows, balance, spent, rotation: keys.rotation, noteDigest }
}

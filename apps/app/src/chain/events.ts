// SPDX-License-Identifier: GPL-3.0-or-later
// Turns the vault's logs into the events the wallet reads.
import {
  type AdmitEvent,
  type EventPosition,
  type VaultIdentity,
  type WalletEvent,
  WalletError,
} from '@galeon/wallet-core'
import type { VaultLog } from './binding.js'
import type { RawLog } from './rpc.js'

export interface PlacedLog {
  readonly raw: RawLog
  readonly log: VaultLog
}
type NoteLog = Extract<VaultLog, { kind: 'note' }>

/**
 * A deposit or a withdrawal is one event for the wallet and several logs for the vault: first
 * the new notes, then what made them, in the same transaction.
 */
export function walletEvents(vault: VaultIdentity, logs: readonly PlacedLog[]): WalletEvent[] {
  const events: WalletEvent[] = []
  let notes: { readonly tx: string; readonly note: NoteLog }[] = []
  for (const { raw, log } of logs) {
    if (notes.length && notes[0].tx !== raw.tx) throw new WalletError('unclaimed note')
    if (log.kind === 'note') {
      notes.push({ tx: raw.tx, note: log })
      continue
    }
    const made = log.kind === 'keys' ? [] : notes.map((n) => n.note)
    if (log.kind !== 'keys') notes = []
    events.push(frozen(eventOf(vault, position(vault, raw, made[0]?.time ?? 0n), log, made)))
  }
  if (notes.length) throw new WalletError('unclaimed note')
  return events
}

/**
 * Registrations and exits have no time of their own, and nothing reads it. `final` holds because the
 * vault is read only up to the block the network file asks for.
 */
const position = (vault: VaultIdentity, raw: RawLog, time: bigint): EventPosition => ({
  height: raw.blockNumber,
  tx: raw.tx,
  index: raw.index,
  blockHash: raw.blockHash,
  time,
  final: true,
  chain: vault.chain,
  vault: vault.vault,
  version: vault.version,
})

/** Envelopes and keys as the wallet reads them: hex in lowercase, whatever the decoder gives. */
const lower = (hex: string): string => hex.toLowerCase()

/** Frozen with everything in it, so that the wallet can rely on what it worked out before. */
function frozen<T extends object>(x: T): T {
  for (const inner of Object.values(x)) {
    if (typeof inner === 'object' && inner !== null) frozen(inner)
  }
  return Object.freeze(x)
}

function eventOf(
  vault: VaultIdentity,
  at: EventPosition,
  log: Exclude<VaultLog, NoteLog>,
  notes: readonly NoteLog[]
): WalletEvent {
  if (log.kind === 'keys') {
    return { ...at, kind: 'key', ...log.keys, pub: lower(log.keys.pub) }
  }
  if (log.kind === 'exit') {
    if (notes.length) throw new WalletError('output count')
    return { ...at, kind: 'exit', nullifier: log.nullifier }
  }
  const [note] = notes
  if (notes.length !== 1) throw new WalletError('output count')
  const outputs = [{ cm: note.commitment, time: note.time, leaf: note.leaf }]
  const envelopes = [lower(note.envelope)]
  if (log.kind === 'deposit') {
    if (note.commitment !== log.commitment) throw new WalletError('output count')
    const { funder, value } = log
    return {
      ...at,
      kind: 'deposit',
      funder,
      token: vault.token,
      value,
      outputs,
      envelopes,
      aspEnvelope: lower(log.aspEnvelope),
    }
  }
  if (log.nullifiers.length !== 1) throw new WalletError('shape')
  const { amountOut } = log
  const nullifier = log.nullifiers[0]
  return { ...at, kind: 'transact_1x1', nullifier, amountOut, outputs, envelopes }
}

/**
 * The approved payments as events. The chain has only their root, so they carry no place of
 * their own: they go after everything else, in the order of the service's list.
 */
export function approvalEvents(
  vault: VaultIdentity,
  log: readonly WalletEvent[],
  leaves: readonly bigint[]
): AdmitEvent[] {
  const last = log.at(-1)
  if (!last) return []
  const { height, tx, index, blockHash } = last
  const at = position(
    vault,
    { address: '', topics: [], data: '', blockNumber: height, tx, index, blockHash },
    last.time
  )
  return leaves.map((leaf, i) => frozen({ ...at, index: index + 1 + i, kind: 'admit', leaf }))
}

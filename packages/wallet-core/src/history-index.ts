// SPDX-License-Identifier: GPL-3.0-or-later
// Public events a scan checks notes against, indexed once per scan.
import { depositId } from './config.js'
import type { DepositEvent, ReceiptEvent, WalletEvent } from './events.js'
import type { WalletKeys } from './keys.js'
import { type Note, NO_SOURCE, sameSource } from './notes.js'

/** Deposits by deposit id and receipts by `tx:index`, built once per scan. */
export interface HistoryIndex {
  readonly deposits: ReadonlyMap<string, readonly DepositEvent[]>
  readonly receipts: ReadonlyMap<string, readonly ReceiptEvent[]>
}

export const eventKey = (x: { readonly tx: string; readonly index: number }): string =>
  `${x.tx}:${x.index}`

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

export function indexHistory(keys: WalletKeys, log: readonly WalletEvent[]): HistoryIndex {
  const deposits = new Map<string, DepositEvent[]>()
  const receipts = new Map<string, ReceiptEvent[]>()
  for (const x of log) {
    if (x.kind === 'deposit' && x.outputs[0]) {
      push(deposits, depositId(keys.config, x.outputs[0].cm), x)
    } else if (x.kind === 'receipt') push(receipts, eventKey(x), x)
  }
  return { deposits, receipts }
}

/** Checks that a note's claimed deposit and source match public events. */
export function historyReason(ix: HistoryIndex, n: Note): string | null {
  const dep = ix.deposits.get(n.id) ?? []
  if (dep.length !== 1) return 'origin'
  if (sameSource(n.source, NO_SOURCE)) return null
  const source = ix.receipts.get(eventKey(n.source)) ?? []
  if (source.length !== 1) return 'source'
  const [r, d] = [source[0], dep[0]]
  const ok = r.height < d.height && r.to === d.funder && r.token === n.token && r.amount === d.value
  return ok ? null : 'receipt mismatch'
}

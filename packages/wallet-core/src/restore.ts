// SPDX-License-Identifier: GPL-3.0-or-later
import { type VaultConfig, vaultConfig } from './config.js'
import { check } from './errors.js'
import { type EventSource, type KeyEvent, type WalletEvent } from './events.js'
import { type Snapshot, reconcile } from './history.js'
import { BOUNDS, type WalletKeys, deriveKeys } from './keys.js'
import type { Language } from './phrase.js'
import type { Note } from './notes.js'
import {
  type FoundNote,
  type SetAsideEnvelope,
  type WalletSummary,
  scan,
  summarize,
} from './scan.js'

/**
 * Finds every owner index of the phrase that registered a key, at its latest rotation.
 * The latest registration must match the derived keys exactly.
 */
export async function recover(
  phrase: string,
  config: VaultConfig,
  log: readonly Pick<WalletEvent, 'kind'>[],
  language?: Language
): Promise<WalletKeys[]> {
  const found: WalletKeys[] = []
  const keyEvents = log.filter((e): e is KeyEvent => e.kind === 'key')
  for (let index = 0; index <= BOUNDS.owner; index++) {
    const candidate = await deriveKeys(phrase, config, { index, language })
    const records = keyEvents.filter((e) => e.owner === candidate.owner)
    if (!records.length) continue
    const rotation = records.length - 1
    const keys = await deriveKeys(phrase, config, { index, rotation, language })
    const last = records[records.length - 1]
    const r = keys.registration
    const ok = last.auth === r.auth && last.nkh === r.nkh && last.pub === r.pub
    check(ok, 'key digest')
    found.push(keys)
  }
  check(found.length > 0, 'search limit reached')
  return found
}

export interface RestoreRequest {
  readonly phrase: string
  readonly config: VaultConfig
  readonly language?: Language
  /** Main event source. */
  readonly primary: EventSource
  /** Independent second source; it must return the same range and envelopes. */
  readonly secondary: EventSource
  /** First and last height of the range, the first being the vault's birthday. */
  readonly from: number
  readonly to: number
  /** Trusted state at `to`. */
  readonly checkpoint: Snapshot
  /** Accounts besides the owner addresses whose deposits count as the wallet's own. */
  readonly accounts?: readonly bigint[]
}

export interface RestoredWallet {
  readonly keys: WalletKeys
  readonly notes: readonly Note[]
  readonly found: readonly FoundNote[]
  /** Envelopes this wallet could not use. They never count in the balance. */
  readonly setAside: readonly SetAsideEnvelope[]
  readonly summary: WalletSummary
}

/** Restores every owner index of a phrase from public events alone. */
export async function restore(req: RestoreRequest): Promise<RestoredWallet[]> {
  const c = vaultConfig(req.config)
  const [log, mirror] = await Promise.all([
    req.primary.read(req.from, req.to),
    req.secondary.read(req.from, req.to),
  ])
  reconcile(c, log, mirror, req.checkpoint)
  const wallets = await recover(req.phrase, c, log, req.language)
  return Promise.all(
    wallets.map(async (keys) => {
      const { found, notes, setAside } = await scan(keys, log, { accounts: req.accounts })
      return { keys, notes, found, setAside, summary: summarize(keys, log, found) }
    })
  )
}

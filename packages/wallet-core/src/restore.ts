// SPDX-License-Identifier: GPL-3.0-or-later
import { type VaultConfig, vaultConfig } from './config.js'
import { WalletError, check } from './errors.js'
import { type EventSource, type KeyEvent, type WalletEvent } from './events.js'
import type { VaultState } from './final-state.js'
import { type Snapshot, type VerifyOptions, reconcile } from './history.js'
import { BOUNDS, type WalletKeys, deriveKeys } from './keys.js'
import type { Language } from './phrase.js'
import type { Note } from './notes.js'
import type { EnvelopeOpener } from './opener.js'
import {
  type FoundNote,
  type SetAsideEnvelope,
  type WalletSummary,
  defaultOpener,
  scan,
  summarize,
} from './scan.js'
import { remember } from './trees.js'

/**
 * The keys behind an owner's latest registration. Each registration is normally one rotation more,
 * but the same keys can be registered twice, so this steps back until they match exactly.
 */
async function latestRotation(
  records: readonly KeyEvent[],
  derive: (rotation: number) => Promise<WalletKeys>
): Promise<WalletKeys> {
  const last = records[records.length - 1]
  const expected = records.length - 1
  for (let rotation = Math.min(expected, BOUNDS.rotation); rotation >= 0; rotation--) {
    const keys = await derive(rotation)
    const r = keys.registration
    if (last.auth === r.auth && last.nkh === r.nkh && last.pub === r.pub) return keys
  }
  throw new WalletError(expected > BOUNDS.rotation ? 'search limit reached' : 'key digest')
}

/** Finds every owner index of the phrase that registered a key, at its latest rotation. */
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
    const derive = (rotation: number) => deriveKeys(phrase, config, { index, rotation, language })
    found.push(await latestRotation(records, derive))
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
  /**
   * Final state of the vault at `to`: tree roots and sizes and both running hashes, read at
   * one finalized block. Required unless `verify.mode` is `full`.
   */
  readonly finalState?: VaultState
  /** How to check the history, and where to save progress. Final-state check by default. */
  readonly verify?: VerifyOptions
  /** Opens envelopes. Defaults to this thread, as in `scan`. */
  readonly opener?: EnvelopeOpener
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
  const verify = { finalState: req.finalState, ...req.verify }
  const checked = await reconcile(c, log, mirror, req.checkpoint, verify)
  remember(log, checked.trees)
  const wallets = await recover(req.phrase, c, log, req.language)
  const opener = req.opener ?? (await defaultOpener())
  const options = { accounts: req.accounts, opener, disputed: checked.disputed }
  return Promise.all(
    wallets.map(async (keys) => {
      const { found, notes, setAside } = await scan(keys, log, options)
      return { keys, notes, found, setAside, summary: summarize(keys, log, found) }
    })
  )
}

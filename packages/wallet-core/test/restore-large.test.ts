// SPDX-License-Identifier: GPL-3.0-or-later
// Restore of generated histories: the default path against the full check with the HPKE
// library. The 10,000-payment case takes minutes; set WALLET_LARGE=1 to run it.
import { describe, expect, it } from 'vitest'
import {
  type Canonical,
  type RestoreRequest,
  type RestoredWallet,
  MemoryEventSource,
  MemoryProgressStore,
  Trees,
  digest,
  hpkeOpener,
  loadSodiumX25519,
  localOpener,
  restore,
  snapshot,
  vaultStateOf,
} from '../src/index.js'
import { generateHistory } from './generate.js'

/** Everything a restore returns that two paths must agree on. */
function outcome(wallets: readonly RestoredWallet[]) {
  return wallets.map((w) => ({
    owner: w.keys.owner,
    notes: w.notes,
    balance: w.summary.balance,
    noteDigest: w.summary.noteDigest,
    history: digest(
      w.found.map((f) => ({
        at: { ...f.at },
        provenance: { ...f.provenance },
        received: f.received,
        cm: w.summary.rows.find((r) => r.note === f.note)?.commitment ?? null,
      })) as unknown as Canonical
    ),
    setAside: w.setAside,
  }))
}

async function compare(payments: number) {
  const h = await generateHistory(payments)
  const base: RestoreRequest = {
    phrase: h.phrase,
    config: h.config,
    primary: new MemoryEventSource(h.log),
    secondary: new MemoryEventSource(structuredClone(h.log)),
    from: 1,
    to: h.log.length,
    checkpoint: snapshot(h.log),
    finalState: vaultStateOf(Trees.of(h.log), h.log),
    accounts: h.accounts,
  }
  const current = outcome(await restore({ ...base, opener: hpkeOpener, verify: { mode: 'full' } }))
  const progress = new MemoryProgressStore()
  const reworked = await restore({
    ...base,
    opener: localOpener(await loadSodiumX25519()),
    verify: { progress },
  })
  expect(outcome(reworked)).toEqual(current)
  expect(outcome(await restore(base))).toEqual(current)
  expect(current[0].notes.length).toBeGreaterThan(payments / 5)
  expect(current[0].balance).toBeGreaterThan(0n)
  expect((await progress.load())?.index).toBe(h.log.length - 1)
}

describe('restore of a generated history', () => {
  it('gives the same notes, balance and history at 1,000 payments', () => compare(1_000), 120_000)
  // Opt-in, not a lost test: it takes minutes, so CI runs the 1,000-payment case above only
  it.runIf(process.env.WALLET_LARGE)(
    'gives the same notes, balance and history at 10,000 payments',
    () => compare(10_000),
    1_800_000
  )
})

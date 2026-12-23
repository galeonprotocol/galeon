// SPDX-License-Identifier: GPL-3.0-or-later
import { startDemo } from '../../src/demo/demo.js'
import { WalletSession, newPhrase } from '../../src/wallet/wallet-session.js'

const SHOP = 0x5409n

/** The whole journey on this page. Returns what happened and how long each part took. */
async function journey(change: { zkey?: string }) {
  const manifest = await (await fetch('/circuits/manifest.json')).json()
  if (change.zkey) manifest.transact_1x1.zkey.sha256 = change.zkey
  const { vault, prover, pay } = await startDemo(manifest, '/arkworks/prover.js')
  const ms: Record<string, number> = {}
  const timed = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const start = performance.now()
    const result = await run()
    ms[name] = Math.round(performance.now() - start)
    return result
  }
  const wallet = await timed('create', () => WalletSession.create(vault, prover, newPhrase()))
  await timed('pay', () => pay(wallet.owner, 75_000_000n))
  const prepared = await timed('prove', () => wallet.prepare(30_000_000n, SHOP))
  await timed('send', () => wallet.send(prepared))
  const again = await timed('prove again', () => wallet.prepare(45_000_000n, SHOP))
  await wallet.send(again)
  const { balance } = await wallet.view()
  const stored = localStorage.length + sessionStorage.length + (await indexedDB.databases()).length
  const { engine } = prover
  prover.close()
  return {
    engine,
    isolated: crossOriginIsolated,
    paid: String(vault.paidTo(SHOP)),
    balance: String(balance),
    stored,
    ms,
  }
}

Object.assign(globalThis, { journey })

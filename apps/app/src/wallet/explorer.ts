// SPDX-License-Identifier: GPL-3.0-or-later
// Where anyone can look a transaction up. It is another company's site, so the app never asks it for
// anything by itself: only a person who opens the link does.

const EXPLORERS: ReadonlyMap<bigint, string> = new Map([
  [8453n, 'https://basescan.org'],
  [84532n, 'https://sepolia.basescan.org'],
])

/** The page of a transaction, or `undefined` on a network without an explorer. */
export function explorerPage(chain: bigint, tx: string): string | undefined {
  const site = EXPLORERS.get(chain)
  return site && /^[0-9a-f]{64}$/.test(tx) ? `${site}/tx/0x${tx}` : undefined
}

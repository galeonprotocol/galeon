// SPDX-License-Identifier: GPL-3.0-or-later
import { WalletError } from '../src/index.js'

/** Runs `fn` and returns the reason it was rejected with. Fails if it was accepted. */
export async function rejection(fn: () => unknown): Promise<string> {
  try {
    await fn()
  } catch (err) {
    if (err instanceof WalletError) return err.reason
    throw err
  }
  throw new Error('accepted')
}

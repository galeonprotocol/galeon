// SPDX-License-Identifier: GPL-3.0-or-later
// The simulated vault runs inside the page, so it would answer even in airplane mode. This puts
// the phone's real connection in between.
import { ConnectionError, type Vault } from '../vault/vault.js'

/** The same vault, reachable only while `online` says so. An answer can also get lost. */
export function overConnection(vault: Vault, online: () => boolean): Vault {
  const call = async <T>(run: () => Promise<T>): Promise<T> => {
    if (!online()) throw new ConnectionError()
    const result = await Promise.allSettled([run()])
    if (!online()) throw new ConnectionError()
    if (result[0].status === 'rejected') throw result[0].reason
    return result[0].value
  }
  return {
    config: vault.config,
    read: (from, to) => call(() => vault.read(from, to)),
    tip: () => call(() => vault.tip()),
    register: (keys) => call(() => vault.register(keys)),
    withdraw: (args) => call(() => vault.withdraw(args)),
  }
}

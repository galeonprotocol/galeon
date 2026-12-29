// SPDX-License-Identifier: GPL-3.0-or-later
// Puts a connection that a test can cut in front of a vault.
import { ConnectionError, type Vault } from '../../src/vault/vault.js'

/** The same vault, reachable only while `online` says so. An answer can also get lost. */
export function overConnection(vault: Vault, online: () => boolean): Vault {
  /** `sends` if losing the answer leaves open whether the call went through. */
  const call = async <T>(run: () => Promise<T>, sends = false): Promise<T> => {
    if (!online()) throw new ConnectionError()
    const result = await Promise.allSettled([run()])
    if (!online()) throw new ConnectionError(sends)
    if (result[0].status === 'rejected') throw result[0].reason
    return result[0].value
  }
  return {
    identity: vault.identity,
    history: () => call(() => vault.history()),
    register: (owner, sign) => call(() => vault.register(owner, sign), true),
    viewingKey: (owner) => call(() => vault.viewingKey(owner)),
    ether: (account) => call(() => vault.ether(account)),
    withdraw: (args) => call(() => vault.withdraw(args), true),
    publicReturn: (args, sign) => call(() => vault.publicReturn(args, sign), true),
  }
}

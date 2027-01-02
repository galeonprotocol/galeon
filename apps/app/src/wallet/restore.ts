// SPDX-License-Identifier: GPL-3.0-or-later
// Finds the wallet of a phrase in the vault's history. It asks the node for everything and for
// nothing in particular, so the node can't tell whose wallet is coming back.
import {
  type Language,
  type WalletKeys,
  BOUNDS,
  WalletError,
  deriveKeys,
  latestKeys,
  recover,
  verifyHistory,
} from '@galeon/wallet-core'
import { ConnectionError, type Vault, type VaultHistory } from '../vault/vault.js'

/** A history that can't be read, or doesn't add up, says nothing about anyone's wallet. */
async function checkedHistory(vault: Vault): Promise<VaultHistory> {
  try {
    const read = await vault.history()
    await verifyHistory(vault.identity, read.log, { finalState: read.state })
    return read
  } catch {
    throw new ConnectionError()
  }
}

/**
 * The keys of the only wallet `phrase` has in this vault, and the history they were found in. Fails with `no wallet` if it has none,
 * and with `several wallets` if there are more, because one of them alone isn't all the money.
 */
export async function findWallet(
  vault: Vault,
  phrase: string,
  language: Language
): Promise<{ readonly keys: WalletKeys; readonly history: VaultHistory }> {
  const { identity } = vault
  const history = await checkedHistory(vault)
  const { log } = history
  const wallets = await recover(phrase, identity, log, language).catch(async (err: unknown) => {
    // It also fails for a wallet that is there and that it can't open.
    if (await isRegistered(vault, log, phrase, language)) throw err
    throw new WalletError('no wallet')
  })
  if (wallets.length > 1) throw new WalletError('several wallets')
  return { keys: wallets[0], history }
}

async function isRegistered(
  { identity }: Vault,
  log: VaultHistory['log'],
  phrase: string,
  language: Language
): Promise<boolean> {
  const owners = new Set(latestKeys(log).map((e) => e.owner))
  for (let index = 0; index <= BOUNDS.owner; index++) {
    if (owners.has((await deriveKeys(phrase, identity, { index, language })).owner)) return true
  }
  return false
}

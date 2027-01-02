// SPDX-License-Identifier: GPL-3.0-or-later
// The vault this app talks to, and nothing else says which one it is. Without one the app can't be
// built: see `deployed`.
import { type VaultBinding, missingIn } from './binding.js'
import { galeonVault } from './galeon-vault.js'
import { NETWORK_FIELDS, type Network, type NetworkField, parseNetwork } from './network.js'

export interface Deployment {
  /** These fields and no others, because all of them are published with the app. */
  readonly network: Readonly<Record<NetworkField, string | number>>
  /** The contract's encoding: `galeonVault` of galeon-vault.ts. */
  readonly binding: VaultBinding
}

/*
 * `vault:use` writes the vault here, from the public record of its deployment and the relay's address.
 * Then run `organisation check`. The README has both.
 */
const vault = '0x90b864193ada2eac9606070943589b86bc7294a2'
const usdc = '0x036cbd53842c5426634e7929541ec2318f3dcf7e'
export const deployment: Deployment | undefined = {
  network: {
    ...{ vault, keystore: vault, token: usdc },
    chain: 84532,
    version: 1,
    configId: '0x8112b8f73692a6fe8f54035496fe4db688ec1762f907a667e5c2417e06822ae5',
    startBlock: 79860830,
    readTag: 'latest',
    rpcUrl: 'https://base-sepolia-rpc.publicnode.com',
    logRange: 50000,
    approvalsUrl: '/approvals.json',
    senderUrl: 'https://galeon-relay-testnet.up.railway.app',
  },
  binding: galeonVault,
}

/** The deployment, checked. Throws a message that says what to fill in. */
export function deployed(d: Deployment | undefined): {
  readonly network: Network
  readonly binding: VaultBinding
} {
  const file = 'apps/app/src/chain/deployment.ts'
  if (!d) throw new Error(`There is no vault to talk to. Fill in ${file}.`)
  const extra = Object.keys(d.network).find((x) => !NETWORK_FIELDS.some((name) => name === x))
  if (extra) throw new Error(`The field "${extra}" in ${file} has no use, and would be published.`)
  const missing = missingIn(d.binding)
  if (missing) throw new Error(`The binding in ${file} has no "${missing}".`)
  try {
    return { network: parseNetwork(d.network), binding: d.binding }
  } catch (err) {
    const field = err instanceof Error ? err.message.replace(/^network /, '') : 'network'
    throw new Error(`The field "${field}" in ${file} is missing or not valid.`, { cause: err })
  }
}

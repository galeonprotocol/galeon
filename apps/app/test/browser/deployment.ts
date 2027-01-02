// SPDX-License-Identifier: GPL-3.0-or-later
// What the page of the browser test talks to: the node in network.ts, on the page's own address.
import type { Deployment } from '../../src/chain/deployment.js'
import { galeonVault } from '../../src/chain/galeon-vault.js'

const address = (byte: string) => '0x' + byte.repeat(20)

export const testDeployment: Deployment = {
  network: {
    ...{ chain: 31337, vault: address('11'), token: address('22'), keystore: address('11') },
    ...{ version: 1, configId: '0x' + 'c0'.repeat(32), startBlock: 1, readTag: 'latest' },
    ...{ rpcUrl: '/test/rpc', logRange: 50_000 },
    ...{ approvalsUrl: '/test/approvals.json', senderUrl: '/test/relay' },
  },
  binding: galeonVault,
}

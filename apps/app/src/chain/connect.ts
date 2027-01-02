// SPDX-License-Identifier: GPL-3.0-or-later
// Puts the app together for its network.
import { type BrowserProver, type CircuitFiles, createProver } from '@galeon/prover'
import type { Services } from '../app/app.js'
import { httpApprovals } from './approvals.js'
import { ChainVault } from './chain-vault.js'
import { type Deployment, deployed } from './deployment.js'
import { Rpc, httpTransport } from './rpc.js'
import { relaySender } from './sender.js'
import { DeviceLogs } from './stored-logs.js'

export function connect(
  deployment: Deployment | undefined,
  circuits: Readonly<Record<'transact_1x1' | 'ragequit', CircuitFiles>>,
  arkworksUrl: string
): Services & { readonly prover: BrowserProver } {
  const { network, binding } = deployed(deployment)
  const prover = createProver({ arkworksUrl, artifacts: circuits })
  return {
    vault: new ChainVault({
      network,
      binding,
      rpc: new Rpc(httpTransport(network.rpcUrl), network.logRange),
      sender: relaySender(network.senderUrl),
      approvals: httpApprovals(network.approvalsUrl),
      stored: new DeviceLogs(network.identity, network.startBlock),
    }),
    prover,
    prepare: () => prover.load('transact_1x1'),
  }
}

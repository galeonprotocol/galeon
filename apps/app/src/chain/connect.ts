// SPDX-License-Identifier: GPL-3.0-or-later
// Puts the app together for a network, as `demo/demo.ts` does for the simulated vault.
import { type BrowserProver, type CircuitFiles, createProver } from '@galeon/prover'
import type { Services } from '../app/app.js'
import { vaultBinding } from './abi.js'
import { httpApprovals } from './approvals.js'
import type { VaultBinding } from './binding.js'
import { ChainVault } from './chain-vault.js'
import { parseNetwork } from './network.js'
import { Rpc, httpTransport } from './rpc.js'
import { httpSender } from './sender.js'

export function connect(
  file: unknown,
  circuits: { readonly transact_1x1: CircuitFiles },
  arkworksUrl: string,
  binding: VaultBinding | undefined = vaultBinding
): Services & { readonly prover: BrowserProver } {
  if (!binding) throw new Error('no contract ABI')
  const network = parseNetwork(file)
  const { transact_1x1 } = circuits
  const prover = createProver({ arkworksUrl, artifacts: { transact_1x1 } })
  return {
    vault: new ChainVault({
      network,
      binding,
      rpc: new Rpc(httpTransport(network.rpcUrl), network.logRange),
      sender: httpSender(network.senderUrl),
      approvals: httpApprovals(network.approvalsUrl),
    }),
    prover,
    prepare: () => prover.load('transact_1x1'),
  }
}

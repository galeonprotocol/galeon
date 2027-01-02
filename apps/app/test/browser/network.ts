// SPDX-License-Identifier: GPL-3.0-or-later
// A node, a stand-in for the relay and an approvals list for the browser test, over HTTP. Each
// address has its own vault, so that the scenarios can run side by side. The vault double checks
// real proofs.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin, PreviewServer } from 'vite'
import { nodeProver } from '../../scripts/lib/prover.js'
import { verificationKey } from '../../scripts/lib/keys.js'
import { ApprovalService, Organisation } from '../../scripts/lib/organisation.js'
import { deployed } from '../../src/chain/deployment.js'
import { CallRefused } from '../../src/chain/rpc.js'
import { formatAddress } from '../../src/app/format.js'
import { WalletSession, newPhrase } from '../../src/wallet/wallet-session.js'
import { withAccounts } from '../double/accounts.js'
import { chainOver } from '../double/chain.js'
import { oldNode } from '../double/old-node.js'
import { SimulatedVault } from '../double/simulated-vault.js'
import { groth16Verifier } from '../double/verifier.js'
import { testDeployment } from './deployment.js'

const PAYER = 0xa11cen
export const EXPLORER = 'https://explorer.invalid'
const { identity } = deployed(testDeployment).network
const verify = groth16Verifier({
  deposit: verificationKey('deposit'),
  transact_1x1: verificationKey('transact_1x1'),
  ragequit: verificationKey('ragequit'),
})

async function open() {
  const chain = chainOver(new SimulatedVault({ identity, verify }))
  const connected = chain.connect({ sender: chain.as(PAYER) })
  const approvals = await ApprovalService.start(connected, chain.approve, [PAYER])
  const organisation = new Organisation(connected, nodeProver, approvals, PAYER)
  // Far along, so that what happens in a scenario is soon settled enough to be kept on the device.
  const node = Object.assign(oldNode(chain, 100_000), { stride: 30_000 })
  const accounts = withAccounts({ ...chain, transport: node.transport }, identity.chain)
  const sent = new Map<string, Promise<object>>()
  /** Like the relay, it gives a repeated call its first answer. */
  const send = (to: string, data: string) => {
    const known = sent.get(data) ?? relayed(to, data)
    sent.set(data, known)
    return known
  }
  const relayed = async (to: string, data: string) => {
    const transaction = '0x' + (await chain.send({ to: BigInt(to), data }))
    const receipt = await chain.transport('eth_getTransactionReceipt', [transaction])
    const worked = (receipt as { status: string }).status === '0x1'
    return { status: worked ? 'done' : 'reverted', id: transaction, transaction }
  }
  return { chain, connected, accounts, approvals, organisation, send }
}
const networks = new Map<string, ReturnType<typeof open>>()
const networkAt = (host: string) => {
  const known = networks.get(host) ?? open()
  networks.set(host, known)
  return known
}

/** Pays the person at `address` on the network of `host`. Approve it with what this returns. */
export async function pay(host: string, address: string, value: bigint) {
  const { organisation, approvals } = await networkAt(host)
  const tx = await organisation.pay(BigInt(address), value)
  return () => approvals.review(tx)
}

/** The address of another person who registered on the network of `host`. */
export async function otherAccount(host: string): Promise<string> {
  const { connected } = await networkAt(host)
  const { owner } = await WalletSession.create(connected, nodeProver, newPhrase())
  return formatAddress(owner)
}

/** Sends money straight to an address, as an ordinary wallet would. It never enters the vault. */
export async function sendStraight(host: string, address: string, value: bigint) {
  const { chain } = await networkAt(host)
  chain.sendStraight(BigInt(address), value)
}

/** Gives the account at `address` some ETH on the network of `host`. */
export async function fund(host: string, address: string) {
  const { accounts } = await networkAt(host)
  accounts.fund(BigInt(address))
}

async function answer(req: IncomingMessage) {
  const { chain, accounts, send } = await networkAt(req.headers.host ?? '')
  if (req.url === '/approvals.json') return { leaves: chain.leaves.map(String) }
  let text = ''
  for await (const chunk of req) text += chunk
  const body = JSON.parse(text)
  if (req.url === '/relay/') return send(body.to, body.data)
  try {
    return { result: await accounts.transport(body.method, body.params) }
  } catch (err) {
    return { error: err instanceof CallRefused ? { data: err.data } : { code: -32000 } }
  }
}

/** Serves the network beside the app, and gives the app's code the address of it. */
export const testNetwork = (): Plugin => ({
  name: 'test-network',
  enforce: 'pre',
  transform(code, id) {
    // A chain on this computer has no explorer, so the test gives it a made-up one.
    if (id.endsWith('/src/wallet/explorer.ts')) {
      return code.replace('new Map([', `new Map([[31337n, '${EXPLORER}'],`)
    }
    if (!id.endsWith('/src/chain/deployment.ts')) return undefined
    const mine = JSON.stringify(import.meta.dirname + '/deployment.ts')
    const rest = code.replaceAll('export const deployment', 'export const published')
    return `${rest}\nexport { testDeployment as deployment } from ${mine}`
  },
  configurePreviewServer(server: PreviewServer) {
    server.middlewares.use('/test', async (req: IncomingMessage, res: ServerResponse) => {
      const reply = await answer(req).catch(() => ({ error: 'bad request' }))
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(reply))
    })
  },
})

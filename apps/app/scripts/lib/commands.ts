// SPDX-License-Identifier: GPL-3.0-or-later
// The organisation's side on a test network: pay a person, and approve the payment.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { type Prover, WalletError, latestKeys, viewingKem } from '@galeon/wallet-core'
import { ERC20, createContract } from 'micro-eth-signer/abi.js'
import { approvalSummary, parseApprovals } from '../../src/chain/approvals.js'
import type { VaultBinding } from '../../src/chain/binding.js'
import { ChainVault } from '../../src/chain/chain-vault.js'
import type { Network } from '../../src/chain/network.js'
import { Rpc, type Transport, hexAddress } from '../../src/chain/rpc.js'
import { ApprovalService, Organisation } from './organisation.js'
import { Account } from './account.js'

export interface Settings {
  readonly network: Network
  readonly transport: Transport
  readonly binding: VaultBinding
  readonly prover: Prover
  /** Where the approved payments are kept, in order. */
  readonly approvalsFile: string
  /** Hex keys of test accounts, from the environment. */
  readonly payerKey: string
  readonly publisherKey: string
  /** 32 bytes in hex, for the key that deposits seal their approval envelope to. */
  readonly approvalSeed: string
}

export function readApprovals(file: string): readonly bigint[] {
  if (!existsSync(file)) return []
  const text = readFileSync(file, 'utf8')
  const leaves = parseApprovals(JSON.parse(text))
  // An unreadable list must stop everything: publishing from it would drop every approval.
  if (!leaves.length && !/"leaves":\s*\[\s*\]/.test(text)) throw new Error(`${file} is damaged`)
  return leaves
}

export const approvalsJson = (leaves: readonly bigint[]): string =>
  JSON.stringify({ leaves: leaves.map(String) }) + '\n'

const token = createContract(ERC20)

export async function commands(s: Settings) {
  const { network, transport, binding } = s
  const { identity } = network
  const rpc = new Rpc(transport, network.logRange)
  const account = (key: string) => new Account(key, identity.chain, transport)
  const [payer, publisher] = [account(s.payerKey), account(s.publisherKey)]
  const approvals = async () => readApprovals(s.approvalsFile)
  const as = (sender: Account) => new ChainVault({ network, rpc, binding, sender, approvals })
  const [paying, publishing] = [as(payer), as(publisher)]

  const approve = async (leaf: bigint) => {
    const leaves = await approvals()
    const next = leaves.includes(leaf) ? leaves : [...leaves, leaf]
    // Written first: wallets ignore what the vault doesn't have yet, and a failed call can be
    // repeated. The other way round, a lost file would undo every approval.
    writeFileSync(s.approvalsFile, approvalsJson(next))
    await publishing.publishApprovals(approvalSummary(next))
  }
  const seed = Uint8Array.from(Buffer.from(s.approvalSeed.replace(/^0x/, ''), 'hex'))
  if (seed.length !== 32) throw new Error('the approval seed needs 32 bytes')
  const keys = await viewingKem.deriveKeyPair(seed)
  const service = await ApprovalService.start(publishing, approve, [payer.address], keys)
  const organisation = new Organisation(paying, s.prover, service, payer.address)

  /** Lets the vault take exactly this deposit, unless it already may. */
  async function allow(value: bigint): Promise<void> {
    const [owner, spender] = [hexAddress(payer.address), hexAddress(identity.vault)]
    const hex = (bytes: Uint8Array) => '0x' + Buffer.from(bytes).toString('hex')
    const data = hex(token.allowance.encodeInput({ owner, spender }))
    const allowed = BigInt(await rpc.call({ to: identity.token, data }))
    if (allowed >= value) return
    const tx = await payer.send({
      to: identity.token,
      data: hex(token.approve.encodeInput({ spender, value })),
    })
    for (let i = 0; i < 60; i++) {
      const receipt = await rpc.receipt(tx)
      if (receipt?.ok) return
      if (receipt) break
      await new Promise((done) => setTimeout(done, 1000))
    }
    throw new Error('the token did not take the allowance')
  }

  return {
    /** The key the vault must publish for approval envelopes. */
    approvalKey: service.pub,
    /**
     * The person who registered last. Anyone can register, so compare it with the person's
     * phone before paying.
     */
    async lastOwner(): Promise<bigint> {
      const last = latestKeys((await paying.history()).log).at(-1)
      if (!last) throw new WalletError('unregistered')
      return last.owner
    },
    async pay(owner: bigint, value: bigint): Promise<string> {
      if (!(await paying.viewingKey(owner))) throw new WalletError('unregistered')
      await allow(value)
      return organisation.pay(owner, value)
    },
    approve: (tx: string): Promise<boolean> => service.review(tx.replace(/^0x/, '')),
  }
}

/**
 * Reads the vault as the app does: the chain, the summary, every event and an owner record. Sends
 * nothing, so it can't tell whether the calls, the errors, the token, the version or the
 * configuration are right.
 */
export async function checkNetwork(
  s: Pick<Settings, 'network' | 'transport' | 'binding'>
): Promise<string> {
  const { network, transport, binding } = s
  const chain = await transport('eth_chainId', [])
  if (chain !== '0x' + network.identity.chain.toString(16)) {
    throw new Error(`the endpoint is on chain ${Number(chain)}, not ${network.identity.chain}`)
  }
  const sender = { send: () => Promise.reject(new Error('a check sends nothing')) }
  const rpc = new Rpc(transport, network.logRange)
  const vault = new ChainVault({ network, rpc, binding, sender, approvals: async () => [] })
  const { log } = await vault.history()
  const registered = latestKeys(log)
  // Nobody has address 1, so without registrations its record has to be empty.
  const { owner, pub } = registered.at(-1) ?? { owner: 1n, pub: undefined }
  if ((await vault.viewingKey(owner)) !== pub) throw new Error('the owner record does not match')
  return `ok: ${log.length} events, ${registered.length} people registered`
}

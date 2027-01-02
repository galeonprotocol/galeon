// SPDX-License-Identifier: GPL-3.0-or-later
// The organisation's side on a test network: pay a person, and approve the payment.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { type Prover, WalletError, decodeCode, latestKeys, viewingKem } from '@galeon/wallet-core'
import { ERC20, createContract } from 'micro-eth-signer/abi.js'
import { parseAddress } from '../../src/app/format.js'
import { approvalSummary, parseApprovals } from '../../src/chain/approvals.js'
import type { VaultBinding, VaultSettings } from '../../src/chain/binding.js'
import { ChainVault } from '../../src/chain/chain-vault.js'
import type { Network } from '../../src/chain/network.js'
import { Rpc, type Transport, hexAddress } from '../../src/chain/rpc.js'
import { ApprovalService, Organisation } from './organisation.js'
import type { Account } from '../../src/chain/account.js'
import { testAccount } from './test-account.js'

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

/** Runs `work` while no other process does the same with `file`. */
async function alone<T>(file: string, work: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    throw new Error(`another approval is running. If none is, delete ${lock}`, { cause: err })
  }
  try {
    return await work()
  } finally {
    rmSync(lock, { force: true })
  }
}

/** What is wrong with a code, for whoever pays. */
const WRONG_CODE: Readonly<Record<string, string>> = {
  code: 'that code has a mistake or a part is missing. Copy it again',
  'code network': 'that code is for another network',
  'code version': 'that code is of a newer kind. Update this script',
}

/**
 * Who to pay, from a Galeon code for the network `chain`. For now it also takes an address, which
 * has no check if it is written all in one case.
 */
export function payee(written: string, chain: bigint): bigint {
  const text = written.trim()
  if (/^0x/i.test(text)) {
    const owner = parseAddress(text)
    if (owner) return owner
    throw new Error('that address is not complete or has a mistake')
  }
  try {
    return decodeCode(text, chain)
  } catch (err) {
    const why = err instanceof WalletError && WRONG_CODE[err.reason]
    throw why ? new Error(why, { cause: err }) : err
  }
}

const token = createContract(ERC20)

type Setting = keyof VaultSettings
async function readSetting<K extends Setting>(
  rpc: Rpc,
  { network, binding }: Pick<Settings, 'network' | 'binding'>,
  name: K
): Promise<VaultSettings[K]> {
  const { encode, decode } = binding.settings[name]
  return decode(await rpc.read({ to: network.identity.vault, data: encode() }))
}

/** The keys that a seed gives. The vault is deployed with `pub`, in hex. */
export async function approvalKeys(hex: string) {
  const seed = Uint8Array.from(Buffer.from(hex.replace(/^0x/, ''), 'hex'))
  if (seed.length !== 32) throw new Error('the approval seed needs 32 bytes')
  const keys = await viewingKem.deriveKeyPair(seed)
  const bytes = new Uint8Array(await viewingKem.serializePublicKey(keys.publicKey))
  return { keys, pub: Buffer.from(bytes).toString('hex') }
}

export async function commands(s: Settings) {
  const { network, transport, binding } = s
  const { identity } = network
  const rpc = new Rpc(transport, network.logRange)
  const account = (key: string) => testAccount(key, identity.chain, transport)
  const [payer, publisher] = [account(s.payerKey), account(s.publisherKey)]
  const approvals = async () => readApprovals(s.approvalsFile)
  const as = (sender: Account) => new ChainVault({ network, rpc, binding, sender, approvals })
  const [paying, publishing] = [as(payer), as(publisher)]

  const approve = (leaf: bigint) => alone(s.approvalsFile, () => publish(leaf))
  async function publish(leaf: bigint): Promise<void> {
    const leaves = await approvals()
    // The vault takes the root of whatever list it gets. One without its own approvals would undo
    // them. Extra ones at the end are from a call that failed, and go out now.
    const { root, size } = await publishing.approved()
    const same = approvalSummary(leaves.slice(0, size))
    if (same.size !== size || same.root !== root) {
      throw new Error(`${s.approvalsFile} is missing approvals that the vault has`)
    }
    const next = leaves.includes(leaf) ? leaves : [...leaves, leaf]
    // Written first: wallets ignore what the vault doesn't have yet, and a failed call can be
    // repeated. The other way round, a lost file would undo every approval.
    writeFileSync(`${s.approvalsFile}.new`, approvalsJson(next))
    renameSync(`${s.approvalsFile}.new`, s.approvalsFile)
    await publishing.publishApprovals(approvalSummary(next))
  }
  const { keys } = await approvalKeys(s.approvalSeed)
  const service = await ApprovalService.start(publishing, approve, [payer.address], keys)
  const organisation = new Organisation(paying, s.prover, service, payer.address)

  /** Lets the vault take exactly this deposit, unless it already may. */
  async function allow(value: bigint): Promise<void> {
    const [owner, spender] = [hexAddress(payer.address), hexAddress(identity.vault)]
    const hex = (bytes: Uint8Array) => '0x' + Buffer.from(bytes).toString('hex')
    const data = hex(token.allowance.encodeInput({ owner, spender }))
    const allowed = BigInt(await rpc.read({ to: identity.token, data }))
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
      const last = (await paying.history()).log.findLast((e) => e.kind === 'key')
      if (!last) throw new WalletError('unregistered')
      return last.owner
    },
    async pay(owner: bigint, value: bigint): Promise<string> {
      // The deposit asks again. This is before the allowance and the proof.
      await paying.checkRelease()
      // Sealed to another key, nobody could open the payment's record, and so approve it.
      if ((await readSetting(rpc, s, 'approvalsKey')) !== service.pub) {
        throw new Error('the approval seed is not the one of this vault')
      }
      if (!(await paying.payeeKey(owner))) throw new WalletError('unregistered')
      await allow(value)
      return organisation.pay(owner, value)
    },
    approve: (tx: string): Promise<boolean> => service.review(tx.replace(/^0x/, '')),
  }
}

type Reading = Pick<Settings, 'network' | 'transport' | 'binding'>

/** The vault for reading only. */
function reader({ network, transport, binding }: Reading): ChainVault {
  const sender = { send: () => Promise.reject(new Error('a check sends nothing')) }
  const rpc = new Rpc(transport, network.logRange)
  return new ChainVault({ network, rpc, binding, sender, approvals: async () => [] })
}

/** How many approvals the vault has now, and their root. */
export const vaultApprovals = (s: Reading) => reader(s).approved()

/**
 * Reads the vault as the app does: the chain, the summary, every event and an owner record. It also
 * compares the network file with the vault's own settings. It sends nothing, so it can't tell
 * whether the vault takes the app's calls.
 */
export async function checkNetwork(s: Reading): Promise<string> {
  const { network, transport, binding } = s
  const chain = await transport('eth_chainId', [])
  if (chain !== '0x' + network.identity.chain.toString(16)) {
    throw new Error(`the endpoint is on chain ${Number(chain)}, not ${network.identity.chain}`)
  }
  const rpc = new Rpc(transport, network.logRange)
  const vault = reader(s)
  const { identity, keystore, startBlock } = network
  const { token, version, configId } = identity
  const wanted = { token, version, configId, keystore }
  for (const name of Object.keys(wanted) as (keyof typeof wanted)[]) {
    const found = await readSetting(rpc, { network, binding }, name)
    if (found !== wanted[name]) throw new Error(`the vault has another ${name}: ${found}`)
  }
  const deployedAt = await readSetting(rpc, { network, binding }, 'deploymentBlock')
  if (startBlock !== deployedAt) {
    throw new Error(`startBlock is ${startBlock}, and the vault was deployed at ${deployedAt}`)
  }
  const { log } = await vault.history()
  const registered = latestKeys(log)
  // Nobody has address 1, so without registrations its record has to be empty.
  await vault.payeeKey(registered.at(-1)?.owner ?? 1n)
  await vault.checkRelease()
  return `ok: ${log.length} events, ${registered.length} people registered`
}

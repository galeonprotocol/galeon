// SPDX-License-Identifier: GPL-3.0-or-later
// A deployed vault, read and called over RPC. What it reads is checked against the vault's summary
// at the same block: every note, envelope, spent note and registered owner. The summary comes from
// the same endpoint, so this finds mistakes and gaps. The endpoint still has to be one you trust.
import {
  type VaultIdentity,
  type VaultState,
  type WalletEvent,
  WalletError,
  verifyHistory,
} from '@galeon/wallet-core'
import {
  ConnectionError,
  type DepositCall,
  type PayingVault,
  type Receipt,
  RevertedError,
  type SignKeys,
  type VaultHistory,
  type WithdrawCall,
  withdrawTerms,
} from '../vault/vault.js'
import { type ReadApprovals, approvalSummary } from './approvals.js'
import type { OwnerRecord, Summary, TreeSummary, VaultBinding } from './binding.js'
import { type PlacedLog, approvalEvents, walletEvents } from './events.js'
import type { Network } from './network.js'
import { type Call, CallRefused, type Rpc } from './rpc.js'
import { CallReverted, NotSent, type Sender } from './sender.js'

export interface ChainVaultOptions {
  readonly network: Pick<Network, 'identity' | 'keystore' | 'startBlock' | 'readTag'>
  readonly rpc: Rpc
  readonly binding: VaultBinding
  readonly sender: Sender
  readonly approvals: ReadApprovals
  /** Milliseconds between two looks for a receipt, and looks before giving up. */
  readonly wait?: { readonly every: number; readonly times: number }
}

/** Seconds the owner's signature stays valid. */
const SIGNATURE_TIME = 1800n

export class ChainVault implements PayingVault {
  readonly identity: VaultIdentity
  readonly #options: ChainVaultOptions
  /** Logs that passed the check, up to and including block `read`. */
  #known: { readonly logs: readonly PlacedLog[]; readonly read: number }
  readonly #nothing: { readonly logs: readonly PlacedLog[]; readonly read: number }

  constructor(options: ChainVaultOptions) {
    this.identity = options.network.identity
    this.#options = options
    this.#nothing = { logs: [], read: options.network.startBlock - 1 }
    this.#known = this.#nothing
  }

  async history(): Promise<VaultHistory> {
    const known = this.#known
    try {
      return await this.#load(known)
    } catch (err) {
      if (!(err instanceof WalletError) || known === this.#nothing) throw err
      // The chain may have replaced a block since the last read. Read it all again, once.
      return this.#load(this.#nothing)
    }
  }

  async register(owner: bigint, sign: SignKeys): Promise<Receipt> {
    const { rpc, binding, network } = this.#options
    const [{ time }, { nonce }] = await Promise.all([rpc.block('latest'), this.ownerRecord(owner)])
    const terms = { keystore: network.keystore, nonce, deadline: time + SIGNATURE_TIME }
    const signed = await sign(terms)
    return this.#send(binding.encodeRegister({ ...terms, ...signed }))
  }

  withdraw(call: WithdrawCall): Promise<Receipt> {
    const args = { ...withdrawTerms(call), proof: call.proof }
    return this.#send(this.#options.binding.encodeWithdraw(args))
  }

  deposit(call: DepositCall): Promise<Receipt> {
    return this.#send(this.#options.binding.encodeDeposit(call))
  }

  publishApprovals(approved: TreeSummary): Promise<Receipt> {
    return this.#send(this.#options.binding.encodeApprovals(approved))
  }

  async viewingKey(owner: bigint): Promise<string | undefined> {
    return (await this.ownerRecord(owner)).keys?.pub
  }

  async ownerRecord(owner: bigint): Promise<OwnerRecord> {
    const { rpc, binding } = this.#options
    const data = binding.owner.encode(owner)
    return binding.owner.decode(await rpc.call({ to: this.#options.network.keystore, data }))
  }

  async #load(known: { readonly logs: readonly PlacedLog[]; readonly read: number }) {
    const { rpc, binding } = this.#options
    const to = this.identity.vault
    const [{ number, time: asOf }, { time }] = await Promise.all([
      rpc.block(this.#options.network.readTag),
      rpc.block('latest'),
    ])
    const [summary, fresh] = await Promise.all([
      rpc.call({ to, data: binding.summary.encode() }, number).then(binding.summary.decode),
      this.#logs(known.read + 1, number),
    ])
    // What is known may reach further than this block, and the summary is for this one.
    const logs = [...known.logs.filter(({ raw }) => raw.blockNumber <= number), ...fresh]
    const events = walletEvents(this.identity, logs)
    const approved = await this.#approved(events, summary)
    const state = stateOf(summary, approved.length > 0)
    const log = [...events, ...approved]
    await verifyHistory(this.identity, log, { finalState: state })
    this.#known = { logs, read: number }
    return { log, state, time, asOf }
  }

  async #logs(from: number, to: number): Promise<PlacedLog[]> {
    const { rpc, binding } = this.#options
    const raw = await rpc.logs(this.identity.vault, from, to)
    return raw.flatMap((one) => {
      const log = binding.decodeLog(one)
      return log ? [{ raw: one, log }] : []
    })
  }

  /**
   * The approvals behind the vault's root. If the list is missing or doesn't match, nothing
   * counts as approved: the money still shows, and waits.
   */
  async #approved(log: readonly WalletEvent[], { approved }: Summary) {
    if (approved.size === 0) return []
    const leaves = (await this.#options.approvals()).slice(0, approved.size)
    const events = approvalEvents(this.identity, log, leaves)
    const { root, size } = approvalSummary(leaves)
    const matches = size === approved.size && root === approved.root
    return matches ? events : []
  }

  /**
   * Tries the call first, because a refusal then costs nothing and says why. It is tried from the
   * sender's account, because the vault takes some calls from one account only. Once it is sent, no
   * receipt means nobody knows: it can still land until its deadline.
   */
  async #send(data: string): Promise<Receipt> {
    const call = { to: this.identity.vault, data, from: this.#options.sender.address }
    await this.#try(call)
    const tx = await this.#options.sender.send(call).catch(async (err: unknown) => {
      if (err instanceof NotSent) throw err
      if (err instanceof CallReverted) {
        // The node has to reach that block before it can say why.
        if (err.tx !== undefined) await this.#receipt(err.tx)
        throw new RevertedError(await this.#refusal(call))
      }
      throw new ConnectionError(true, err instanceof ConnectionError ? err.tx : undefined)
    })
    const receipt = await this.#receipt(tx)
    if (!receipt) throw new ConnectionError(true, tx)
    if (!receipt.ok) throw new RevertedError(await this.#refusal(call))
    // Reads may come from a node that is behind, or stop at an older block on purpose.
    const { readTag } = this.#options.network
    await this.#until(async () => (await this.#options.rpc.block(readTag)).number >= receipt.height)
    return { tx, height: receipt.height }
  }

  #receipt(tx: string) {
    return this.#until(() => this.#options.rpc.receipt(tx))
  }

  /** Why the vault refuses a call that failed, if it still does. */
  async #refusal(call: Call): Promise<string> {
    try {
      await this.#try(call)
    } catch (err) {
      if (err instanceof WalletError) return err.reason
      throw new ConnectionError(true)
    }
    return 'reverted'
  }

  async #try(call: Call): Promise<void> {
    const { rpc, binding } = this.#options
    try {
      await rpc.call(call)
    } catch (err) {
      if (err instanceof CallRefused) throw new WalletError(binding.reason(err.data))
      throw err
    }
  }

  /** Looks again and again until there is an answer. Gives up with `undefined`. */
  async #until<T>(look: () => Promise<T | undefined>): Promise<T | undefined> {
    const { wait = { every: 1000, times: 60 } } = this.#options
    for (let i = 0; i < wait.times; i++) {
      const found = await look().catch(() => undefined)
      if (found) return found
      await new Promise((done) => setTimeout(done, wait.every))
    }
    return undefined
  }
}

const stateOf = (s: Summary, approvalsKnown: boolean): VaultState => ({
  state: s.state,
  keystore: s.keystore,
  asp: approvalsKnown ? s.approved : { size: 0, root: 0n },
  nullifiers: { count: s.spentCount, running: s.spentHash },
  deliveries: { count: s.state.size, running: s.deliveredHash },
})

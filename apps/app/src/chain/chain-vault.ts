// SPDX-License-Identifier: GPL-3.0-or-later
// A deployed vault, read and called over RPC. What it reads is checked against the vault's summary
// at the same block: every note, envelope, spent note and registered owner. The summary comes from
// the same endpoint, so this finds mistakes and gaps. The endpoint still has to be one you trust.
import {
  type VaultIdentity,
  type VaultState,
  type WalletEvent,
  WalletError,
  latestKeys,
  verifyHistory,
} from '@galeon/wallet-core'
import {
  ConnectionError,
  DailyLimitError,
  type DepositCall,
  type PayingVault,
  type Receipt,
  type ReturnCall,
  RevertedError,
  type SignKeys,
  type SignOwnerCall,
  type VaultHistory,
  type WithdrawCall,
  withdrawTerms,
} from '../vault/vault.js'
import { LIMITS } from '../vault/limits.js'
import { Account } from './account.js'
import { ApprovalTree, type ReadApprovals } from './approvals.js'
import type { OwnerRecord, Summary, TreeSummary, VaultBinding } from './binding.js'
import { approvalEvents } from './events.js'
import type { Network } from './network.js'
import { type Block, type Call, CallRefused, type Rpc } from './rpc.js'
import { CallReverted, NotSent, type Sender } from './sender.js'
import type { StoredLogs } from './stored-logs.js'
import { type Known, VaultLogs } from './vault-logs.js'

export interface ChainVaultOptions {
  readonly network: Pick<Network, 'identity' | 'keystore' | 'startBlock' | 'readTag'>
  readonly rpc: Rpc
  readonly binding: VaultBinding
  readonly sender: Sender
  readonly approvals: ReadApprovals
  /** Where the device keeps a copy of the public logs. Without it, each visit reads them all. */
  readonly stored?: StoredLogs
  /** Milliseconds between two looks for a receipt, and looks before giving up. */
  readonly wait?: { readonly every: number; readonly times: number }
  /** Milliseconds after which a read stops asking the node. */
  readonly readTime?: number
}

/** A checked history and the block it ends at. */
interface Reading {
  readonly history: VaultHistory
  readonly at: Block
}

/** The blocks of one read: the newest, the one to believe and the last that can't change. */
interface Blocks {
  readonly latest: Block
  readonly at: Block
  readonly settled: Block
}

/** Seconds the owner's signature stays valid. */
const SIGNATURE_TIME = 1800n
/** Most a public return may cost the person, in wei: 0.005 ETH. */
const MOST_GAS_COST = 5n * 10n ** 15n

export class ChainVault implements PayingVault {
  readonly identity: VaultIdentity
  readonly #options: ChainVaultOptions
  readonly #logs: VaultLogs
  readonly #approvals = new ApprovalTree()
  /** The last log put together, to give the same one while nothing changes. */
  #last:
    { readonly events: readonly WalletEvent[]; readonly log: readonly WalletEvent[] } | undefined
  /** The read under way, and the one that starts after it. */
  #running: Promise<Reading> | undefined
  #next: Promise<Reading> | undefined

  constructor(options: ChainVaultOptions) {
    this.identity = options.network.identity
    this.#options = options
    const { startBlock } = options.network
    const { decodeLog } = options.binding
    const { stored } = options
    this.#logs = new VaultLogs({ identity: this.identity, startBlock, decodeLog, stored })
  }

  async history(): Promise<VaultHistory> {
    return (await this.#read()).history
  }

  async register(owner: bigint, sign: SignKeys): Promise<Receipt> {
    const { rpc, binding, network } = this.#options
    await this.checkRelease()
    const [{ time }, { nonce }] = await Promise.all([rpc.block('latest'), this.ownerRecord(owner)])
    const terms = { keystore: network.keystore, nonce, deadline: time + SIGNATURE_TIME }
    const signed = await sign(terms)
    return this.#send(binding.encodeRegister({ ...terms, ...signed }))
  }

  /**
   * It isn't tried at the node first: whoever holds the call can send it, so from then on nobody
   * could say that nothing went out. The sender tries it.
   */
  async withdraw(call: WithdrawCall): Promise<Receipt> {
    const args = { ...withdrawTerms(call), proof: call.proof }
    return this.#send(this.#options.binding.encodeWithdraw(args), false)
  }

  /**
   * From the owner's own account, which has to have what the gas costs. Nobody else can send this
   * call, so it is tried at the node first.
   */
  async publicReturn(call: ReturnCall, sign: SignOwnerCall): Promise<Receipt> {
    const { rpc, binding } = this.#options
    const { chain, vault } = this.identity
    const account = { address: call.terms.owner, sign, chain, transport: rpc.transport }
    const own = new Account({ ...account, after: 'latest', most: MOST_GAS_COST })
    const data = binding.encodePublicReturn(call)
    await this.#try({ to: vault, data, from: own.address })
    return this.#send(data, false, own)
  }

  async deposit(call: DepositCall): Promise<Receipt> {
    await this.checkRelease()
    return this.#send(this.#options.binding.encodeDeposit(call))
  }

  publishApprovals(approved: TreeSummary): Promise<Receipt> {
    return this.#send(this.#options.binding.encodeApprovals(approved))
  }

  async viewingKey(owner: bigint): Promise<string | undefined> {
    return (await this.ownerRecord(owner)).keys?.pub.toLowerCase()
  }

  ether(account: bigint): Promise<bigint> {
    return this.#options.rpc.balance(account)
  }

  async payeeKey(owner: bigint): Promise<string | undefined> {
    const { history, at } = await this.#read()
    const event = latestKeys(history.log).find((e) => e.owner === owner)
    const { keys } = await this.ownerRecord(owner, at)
    const [a, b] = [keys, event].map((k) => k && [k.pub.toLowerCase(), k.nkh, k.auth].join())
    if (a !== b) throw new WalletError('owner record')
    return event?.pub
  }

  /** What the vault has for `owner` at a block, or at the latest one. */
  async ownerRecord(owner: bigint, at?: Block): Promise<OwnerRecord> {
    const { rpc, binding } = this.#options
    const call = { to: this.identity.vault, data: binding.owner.encode(owner) }
    return binding.owner.decode(await rpc.read(call, at))
  }

  /**
   * Stops unless this app knows the code that runs at the vault now. The code can be replaced, so
   * new people and new money wait until the app is updated. Everything else goes on.
   */
  async checkRelease(): Promise<void> {
    const { rpc, binding } = this.#options
    const { known, encode, decode } = binding.release
    const unknown = () => new WalletError('unknown release')
    // Newer code may not even have this function, or answer it in another way.
    const answer = await rpc.call({ to: this.identity.vault, data: encode() }).catch((err) => {
      throw err instanceof CallRefused ? unknown() : err
    })
    let release: bigint | undefined
    try {
      release = decode(answer)
    } catch {
      throw unknown()
    }
    if (!known.includes(release)) throw unknown()
  }

  /** The vault's own account of its approvals, as of now. */
  async approved(): Promise<TreeSummary> {
    const { rpc, binding } = this.#options
    const call = { to: this.identity.vault, data: binding.summary.encode() }
    return binding.summary.decode(await rpc.read(call)).approved
  }

  /**
   * One read at a time. Whoever asks meanwhile shares the next one, and not this one, because it
   * may have started before what they want to see.
   */
  #read(): Promise<Reading> {
    if (this.#next) return this.#next
    if (!this.#running) return this.#start()
    this.#next = this.#running
      .catch(() => {})
      .then(() => {
        this.#next = undefined
        return this.#start()
      })
    return this.#next
  }

  #start(): Promise<Reading> {
    const limit = AbortSignal.timeout(this.#options.readTime ?? LIMITS.read)
    const over = new AbortController()
    const rpc = this.#options.rpc.until(AbortSignal.any([limit, over.signal]))
    const run = this.#load(rpc).finally(() => {
      over.abort() // when one part fails, the others have nothing left to ask
      if (this.#running === run) this.#running = undefined
    })
    this.#running = run
    return run
  }

  async #load(rpc: Rpc): Promise<Reading> {
    const [blocks] = await Promise.all([this.#blocks(rpc), this.#logs.open()])
    const known = await this.#logs.start(rpc, blocks.at)
    try {
      return await this.#check(rpc, blocks, known)
    } catch (err) {
      if (!(err instanceof WalletError)) throw err
      const nothing = this.#logs.forget()
      if (known === nothing) throw err
      // This block may be on another branch, before the last one read, or the copy on the device is
      // wrong. Read it all again, once.
      return this.#check(rpc, blocks, nothing)
    }
  }

  async #blocks(rpc: Rpc): Promise<Blocks> {
    const { readTag } = this.#options.network
    const [settled, latest, safe] = await Promise.all([
      rpc.block('finalized'),
      rpc.block('latest'),
      readTag === 'safe' ? rpc.block('safe') : undefined,
    ])
    const at = safe ?? (readTag === 'latest' ? latest : settled)
    const ordered = (a: Block, b: Block) => a.number <= b.number && a.time <= b.time
    if (!ordered(settled, at) || !ordered(at, latest)) throw new ConnectionError()
    return { latest, at, settled }
  }

  async #check(rpc: Rpc, { latest, at, settled }: Blocks, known: Known): Promise<Reading> {
    const { binding } = this.#options
    const to = this.identity.vault
    const [summary, read] = await Promise.all([
      rpc.read({ to, data: binding.summary.encode() }, at).then(binding.summary.decode),
      this.#logs.upTo(rpc, known, at),
    ])
    const approved = await this.#approved(read.events, summary)
    const state = stateOf(summary, approved.length > 0)
    const log = this.#log(read.events, approved)
    await verifyHistory(this.identity, log, { finalState: state })
    this.#logs.keep(read, settled)
    const end = { height: settled.number, time: settled.time }
    return { history: { log, state, time: latest.time, asOf: at.time, settled: end }, at }
  }

  /**
   * The events and then the approvals: the same list as last time when it has the same in it, so that
   * whoever worked something out from it can tell.
   */
  #log(events: readonly WalletEvent[], leaves: readonly bigint[]): readonly WalletEvent[] {
    const last = this.#last?.events === events ? this.#last.log : undefined
    const before = last?.slice(events.length)
    const same = before?.length === leaves.length
    if (last && same && before.every((e, i) => e.kind === 'admit' && e.leaf === leaves[i]))
      return last
    const log = [...events, ...approvalEvents(this.identity, events, leaves)]
    this.#last = { events, log }
    return log
  }

  /**
   * The approvals behind the vault's root. If the list is missing or doesn't match, nothing
   * counts as approved: the money still shows, and waits.
   */
  async #approved(events: readonly WalletEvent[], { approved }: Summary) {
    if (approved.size === 0 || !events.length) return []
    const leaves = (await this.#options.approvals()).slice(0, approved.size)
    const { root, size } = this.#approvals.summary(leaves)
    const matches = size === approved.size && root === approved.root
    return matches ? leaves : []
  }

  /**
   * With `first` it tries the call at the node, because a refusal then costs nothing and says why.
   * It is tried from the sender's account, because the vault takes some calls from one account only.
   * Once it is sent, no receipt means nobody knows: it can still land until its deadline.
   */
  async #send(data: string, first = true, sender = this.#options.sender): Promise<Receipt> {
    const call = { to: this.identity.vault, data, from: sender.address }
    if (first) await this.#try(call)
    const tx = await sender.send(call).catch(async (err: unknown) => {
      if (err instanceof NotSent || err instanceof DailyLimitError) throw err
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
    const { rpc } = this.#options
    const reached = async () => (await rpc.block(readTag)).number >= receipt.height
    if (!(await this.#until(reached))) throw new ConnectionError(true, tx)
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

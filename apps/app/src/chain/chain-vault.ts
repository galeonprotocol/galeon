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
import { type ReadApprovals, approvalSummary } from './approvals.js'
import type { OwnerRecord, Summary, TreeSummary, VaultBinding } from './binding.js'
import { type PlacedLog, approvalEvents, walletEvents } from './events.js'
import type { Network } from './network.js'
import { type Block, type Call, CallRefused, MOST_PAGES, type RawLog, type Rpc } from './rpc.js'
import { CallReverted, NotSent, type Sender } from './sender.js'

export interface ChainVaultOptions {
  readonly network: Pick<Network, 'identity' | 'keystore' | 'startBlock' | 'readTag'>
  readonly rpc: Rpc
  readonly binding: VaultBinding
  readonly sender: Sender
  readonly approvals: ReadApprovals
  /** Milliseconds between two looks for a receipt, and looks before giving up. */
  readonly wait?: { readonly every: number; readonly times: number }
  /** Milliseconds after which a read stops asking the node. */
  readonly readTime?: number
}

/**
 * Logs from earlier reads, up to and including block `read`. A read that ran out of time leaves what
 * it got, so they may be unchecked: every read checks all of its logs.
 */
interface Known {
  readonly logs: readonly PlacedLog[]
  readonly read: number
  /** Hash of block `read`. Missing before the first read. */
  readonly hash?: string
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
/** Requests for logs after which a long read keeps what it has. */
const PAGES_KEPT = 20

export class ChainVault implements PayingVault {
  readonly identity: VaultIdentity
  readonly #options: ChainVaultOptions
  #known: Known
  readonly #nothing: Known
  /** The read under way, and the one that starts after it. */
  #running: Promise<Reading> | undefined
  #next: Promise<Reading> | undefined

  constructor(options: ChainVaultOptions) {
    this.identity = options.network.identity
    this.#options = options
    this.#nothing = { logs: [], read: options.network.startBlock - 1 }
    this.#known = this.#nothing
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
    const blocks = await this.#blocks(rpc)
    const known = await this.#stillKnown(rpc, blocks.at)
    try {
      return await this.#check(rpc, blocks, known)
    } catch (err) {
      if (!(err instanceof WalletError)) throw err
      this.#known = this.#nothing
      if (known === this.#nothing) throw err
      // This block may be on another branch, before the last one read. Read it all again, once.
      return this.#check(rpc, blocks, this.#nothing)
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

  /** The logs from earlier reads, unless the chain dropped the block they end at. */
  async #stillKnown(rpc: Rpc, at: Block): Promise<Known> {
    const known = this.#known
    if (known.hash === undefined || known.read > at.number) return known
    const { hash } = known.read === at.number ? at : await rpc.block(known.read)
    return hash === known.hash ? known : this.#nothing
  }

  async #check(rpc: Rpc, { latest, at, settled }: Blocks, known: Known): Promise<Reading> {
    const { binding } = this.#options
    const to = this.identity.vault
    const [summary, all] = await Promise.all([
      rpc.read({ to, data: binding.summary.encode() }, at).then(binding.summary.decode),
      this.#logs(rpc, known, at),
    ])
    // What is known may reach further than this block, and the summary is for this one.
    const logs = all.filter(({ raw }) => raw.blockNumber <= at.number)
    const events = walletEvents(this.identity, logs)
    const approved = await this.#approved(events, summary)
    const state = stateOf(summary, approved.length > 0)
    const log = [...events, ...approved]
    await verifyHistory(this.identity, log, { finalState: state })
    this.#known = { logs, read: at.number, hash: at.hash }
    const end = { height: settled.number, time: settled.time }
    return { history: { log, state, time: latest.time, asOf: at.time, settled: end }, at }
  }

  /**
   * The known logs and the new ones up to a block. They are asked for by number, so its hash has to
   * be the same after.
   */
  async #logs(rpc: Rpc, known: Known, at: Block): Promise<readonly PlacedLog[]> {
    if (known.read >= at.number) return known.logs
    if ((at.number - known.read) / rpc.logRange > MOST_PAGES) throw new ConnectionError()
    let { logs, read } = known
    while (read < at.number) {
      const end = Math.min(at.number, read + rpc.logRange * PAGES_KEPT)
      const raw = await rpc.logs(this.identity.vault, read + 1, end)
      const { hash } = await rpc.block(end)
      if (end === at.number && hash !== at.hash) throw new ConnectionError()
      logs = [...logs, ...this.#placed(raw)]
      read = end
      if (end < at.number) this.#known = { logs, read, hash }
    }
    return logs
  }

  #placed(raw: readonly RawLog[]): PlacedLog[] {
    return raw.flatMap((one) => {
      const log = this.#options.binding.decodeLog(one)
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

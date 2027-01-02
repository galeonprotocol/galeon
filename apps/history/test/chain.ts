// SPDX-License-Identifier: GPL-3.0-or-later
// A node with a vault for tests. Its events come from wallet-core's generator, with real envelopes, and
// its logs from the ABI through viem, so none of the service's own decoding is in it.
import { createHash, randomBytes } from 'node:crypto'
import {
  Trees,
  type VaultIdentity,
  type VaultState,
  type WalletEvent,
  isOperation,
  vaultStateOf,
} from '@galeon/wallet-core'
import { answer, callOf, logOf } from '../../app/test/double/abi.js'
import { ChainVault } from '../../app/src/chain/chain-vault.js'
import { Rpc, type Transport, galeonVault } from '../src/vault.js'
import { generateHistory } from '../../../packages/wallet-core/test/generate.js'
import { IDENTITY, asRead, padded } from '../../../packages/wallet-core/test/history-files.js'

export { IDENTITY }

/** Events as the first vault can make them, one output each, in random blocks and transactions. */
export async function generated(payments: number, count: number): Promise<WalletEvent[]> {
  const { log } = await generateHistory(payments)
  const events = asRead(log.filter((e) => e.kind !== 'transact_1x5'))
  return count > events.length ? padded(events, count) : events.slice(0, count)
}

const address = (x: bigint) => '0x' + x.toString(16).padStart(40, '0')
const number = (x: number) => '0x' + x.toString(16)
const NOBODY = address(0n)

/** The logs of one event, in the contract's order. The last one is where the wallet places it. */
function logsOf(e: WalletEvent) {
  if (e.kind === 'key') {
    const keys = { nullifyingKeyHash: e.nkh, authDigest: e.auth, viewingKey: '0x' + e.pub }
    return [
      logOf('KeysRegistered', { owner: address(e.owner), ...keys, leafIndex: 0n, position: 0n }),
    ]
  }
  const paid = { fee: 0n, feeRecipient: NOBODY }
  if (e.kind === 'exit') {
    const { nullifier } = e
    const terms = { commitment: 1n, owner: NOBODY, value: 1n, label: 1n, ...paid }
    return [
      logOf('NullifierSpent', { nullifier, position: 0n, operation: 2 }),
      logOf('PublicReturn', { nullifier, ...terms }),
    ]
  }
  if (!isOperation(e)) throw new Error(e.kind)
  const [{ cm: commitment, leaf, time: timestamp }] = e.outputs
  const envelope = '0x' + e.envelopes[0]
  const note = logOf('NoteAdded', { leafIndex: BigInt(leaf), commitment, timestamp, envelope })
  if (e.kind === 'deposit') {
    const terms = { funder: address(e.funder), value: e.value, ...paid }
    return [note, logOf('Deposit', { commitment, ...terms, approvalsRecord: '0x' + e.aspEnvelope })]
  }
  const { nullifier, amountOut } = e
  const terms = {
    destination: NOBODY,
    amountOut,
    ...paid,
    adapter: NOBODY,
    quoteId: '0x' + '00'.repeat(32),
  }
  return [
    logOf('NullifierSpent', { nullifier, position: 0n, operation: 1 }),
    note,
    logOf('Withdrawal', { nullifiers: [nullifier], ...terms }),
  ]
}

interface Block {
  readonly number: number
  readonly hash: string
  readonly events: readonly WalletEvent[]
}

export const START = 10
export const TIME = 1_800_000_000

export class TestChain {
  blocks: Block[] = []
  /** Blocks after this one can still change. */
  finalized = START
  /** Every request, as `method` and its first parameter. */
  asked: [string, unknown][] = []
  /** Changes an answer, or throws. */
  lie: (method: string, params: readonly unknown[], result: unknown) => unknown = (_m, _p, x) => x
  readonly #states = new Map<string, VaultState>()

  constructor(readonly id: VaultIdentity = IDENTITY) {}

  get latest(): number {
    return START + this.blocks.length - 1
  }
  get events(): WalletEvent[] {
    return this.blocks.flatMap((b) => b.events)
  }

  /** Adds blocks with up to `each` events, and an empty one now and then. */
  grow(events: readonly WalletEvent[], each = 3): this {
    for (let i = 0; i < events.length; i += each) {
      this.#block(events.slice(i, i + each))
      if (i % 5 === 0) this.#block([])
    }
    return this
  }

  settle(at = this.latest): this {
    this.finalized = at
    return this
  }

  /** Replaces every block after `last`. */
  reorganise(last: number, events: readonly WalletEvent[]): this {
    this.blocks = this.blocks.slice(0, last - START + 1)
    return this.grow(events)
  }

  #block(events: readonly WalletEvent[]): void {
    const height = START + this.blocks.length
    const blockHash = randomBytes(32).toString('hex')
    let index = 0
    let leaf = this.events.filter(isOperation).length
    const placed = events.map((e): WalletEvent => {
      index += logsOf(e).length
      const at = { ...e, height, blockHash, index: index - 1 }
      if (!isOperation(at)) return at
      return { ...at, outputs: at.outputs.map((o) => ({ ...o, leaf: leaf++ })) }
    })
    this.blocks.push({ number: height, hash: blockHash, events: placed })
  }

  #at(n: number): Block | undefined {
    // Blocks before the vault have only a number.
    if (n < START)
      return { number: n, hash: createHash('sha256').update(`${n}`).digest('hex'), events: [] }
    return this.blocks[n - START]
  }

  stateAt(hash: string): VaultState {
    const known = this.#states.get(hash)
    if (known) return known
    const end = this.blocks.findIndex((b) => b.hash === hash)
    if (end < 0) throw new Error('no such block')
    const log = this.blocks.slice(0, end + 1).flatMap((b) => b.events)
    const state = vaultStateOf(Trees.of(log), log)
    this.#states.set(hash, state)
    return state
  }

  /** What an honest node tells a reader about the head's block. */
  vaultAt(hash: string) {
    const { number } = this.blocks.find((b) => b.hash === hash)!
    return { block: { number, hash }, state: this.stateAt(hash) }
  }

  #call(data: string, at: 'latest' | { blockHash: string }): string {
    const { name } = callOf(data)
    const { id } = this
    const fixed: Record<string, unknown> = {
      token: address(id.token),
      version: id.version,
      configId: '0x' + id.configId,
      deploymentBlock: BigInt(START),
    }
    if (name in fixed) return answer(name, fixed[name])
    if (name !== 'summary') throw new Error(name)
    const hash = at === 'latest' ? this.#at(this.latest)!.hash : at.blockHash.slice(2)
    const { state, keystore, nullifiers, deliveries } = this.stateAt(hash)
    const tree = ({ root, size }: { root: bigint; size: number }) => ({ root, size: BigInt(size) })
    return answer(name, {
      ...{ state: tree(state), keystore: tree(keystore), approved: tree({ root: 0n, size: 0 }) },
      ...{ spentCount: BigInt(nullifiers.count), spentHash: '0x' + nullifiers.running },
      ...{ deliveredHash: '0x' + deliveries.running, paused: false, switchedOff: false },
    })
  }

  #logs({ fromBlock, toBlock }: Record<string, string>) {
    const inside = this.blocks.filter((b) => b.number >= +fromBlock && b.number <= +toBlock)
    return inside.flatMap((b) => {
      let logIndex = 0
      return b.events.flatMap((e) =>
        logsOf(e).map((log) => ({
          address: address(this.id.vault),
          ...log,
          blockNumber: number(b.number),
          blockHash: '0x' + b.hash,
          transactionHash: '0x' + e.tx,
          logIndex: number(logIndex++),
        }))
      )
    })
  }

  #answer(method: string, params: readonly unknown[]): unknown {
    if (method === 'eth_chainId') return number(Number(this.id.chain))
    if (method === 'eth_getLogs') return this.#logs(params[0] as Record<string, string>)
    if (method === 'eth_call')
      return this.#call((params[0] as { data: string }).data, params[1] as 'latest')
    if (method !== 'eth_getBlockByNumber') throw new Error(method)
    const named: Record<string, number> = { latest: this.latest, finalized: this.finalized }
    const block = this.#at(named[params[0] as string] ?? Number(params[0]))
    if (!block) return null
    const time = number(TIME + 2 * block.number)
    return { number: number(block.number), hash: '0x' + block.hash, timestamp: time }
  }

  readonly transport: Transport = async (method, params) => {
    this.asked.push([method, params[0]])
    return this.lie(method, params, this.#answer(method, params))
  }

  /** What the app reads from the chain by itself. */
  async direct(): Promise<readonly WalletEvent[]> {
    const vault = new ChainVault({
      network: {
        ...{ identity: this.id, keystore: this.id.vault, startBlock: START, readTag: 'latest' },
      },
      rpc: new Rpc(this.transport, 1_000),
      binding: galeonVault,
      sender: { send: () => Promise.reject(new Error('nothing is sent')) },
      approvals: async () => [],
    })
    return (await vault.history()).log
  }
}

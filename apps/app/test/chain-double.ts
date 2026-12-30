// SPDX-License-Identifier: GPL-3.0-or-later
// A node and a contract for tests: the simulated vault behind JSON-RPC. Its encoding is JSON in
// hex and has nothing to do with the contract's. Proofs and signatures are checked for real.
import {
  type WalletEvent,
  Trees,
  WalletError,
  isOperation,
  vaultStateOf,
} from '@galeon/wallet-core'
import { approvalSummary } from '../src/chain/approvals.js'
import type { RegisterArgs, VaultBinding, VaultLog, WithdrawArgs } from '../src/chain/binding.js'
import { ChainVault } from '../src/chain/chain-vault.js'
import { CallRefused, type Call, Rpc, type Transport } from '../src/chain/rpc.js'
import type { SimulatedVault } from '../src/vault/simulated-vault.js'
import type { DepositCall } from '../src/vault/vault.js'

export const pack = (x: unknown): string =>
  '0x' +
  Buffer.from(JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `n${v}` : v))).toString('hex')
export const unpack = (data: string) =>
  JSON.parse(Buffer.from(data.slice(2), 'hex').toString(), (_, v) =>
    typeof v === 'string' && /^n\d+$/.test(v) ? BigInt(v.slice(1)) : v
  )

export const jsonBinding: VaultBinding = {
  summary: { encode: () => pack({ name: 'summary' }), decode: unpack },
  owner: { encode: (owner) => pack({ name: 'owner', args: owner }), decode: unpack },
  encodeRegister: (args) => pack({ name: 'register', args }),
  encodeWithdraw: (args) => pack({ name: 'withdraw', args }),
  encodeDeposit: (args) => pack({ name: 'deposit', args }),
  encodeApprovals: (args) => pack({ name: 'approve', args }),
  decodeLog: ({ data }) => unpack(data) ?? undefined,
  reason: unpack,
}

const number = (x: number) => '0x' + x.toString(16)

/** The logs a vault would write for one event. An approval's has nothing the app can use. */
function logsOf(e: WalletEvent): (VaultLog | null)[] {
  if (e.kind === 'key') {
    const { owner, auth, nkh, pub } = e
    return [{ kind: 'keys', keys: { owner, auth, nkh, pub } }]
  }
  if (e.kind === 'exit') return [{ kind: 'exit', nullifier: e.nullifier }]
  if (!isOperation(e)) return [null]
  const [{ cm, leaf, time }] = e.outputs
  const note = { kind: 'note', leaf, commitment: cm, time, envelope: e.envelopes[0] } as const
  if (e.kind === 'deposit') {
    const { funder, value, aspEnvelope } = e
    return [note, { kind: 'deposit', commitment: cm, funder, value, aspEnvelope }]
  }
  return [note, { kind: 'withdrawal', nullifiers: [e.nullifier], amountOut: e.amountOut }]
}

/** The only account that may publish approvals here. */
export const PUBLISHER = 0x9b11cn

export function chainOver(
  vault: SimulatedVault,
  list?: () => readonly bigint[],
  publisher = PUBLISHER
) {
  const leaves: bigint[] = []
  const published = () => list?.() ?? leaves
  const receipts = new Map<string, unknown>()
  const seen: string[] = []
  const log = async () => (await vault.history()).log

  async function run(on: SimulatedVault, { data, from }: Pick<Call, 'data' | 'from'>) {
    const { name, args } = unpack(data)
    if (name === 'register') {
      return on.registerSigned(args as RegisterArgs, args as RegisterArgs)
    }
    if (name === 'withdraw') {
      const { amountOut, envelopes, ...rest } = args as WithdrawArgs
      return on.withdraw({ ...rest, amount: amountOut, envelope: envelopes[0] })
    }
    // The vault takes a payment only from who pays it, and approvals only from their publisher.
    if (from !== (name === 'deposit' ? args.funder : publisher)) throw new WalletError('caller')
    if (name === 'deposit') return on.deposit(args as DepositCall)
    const { root, size } = approvalSummary(published())
    if (args.root !== root || args.size !== size) throw new WalletError('approvals')
    return on.approve(published().at(-1) as bigint)
  }

  async function read({ data, from }: { data: string; from?: string }, block: string) {
    const { name, args } = unpack(data)
    const all = await log()
    if (name === 'owner') {
      const e = all.find((x) => x.kind === 'key' && x.owner === args)
      return pack({
        keys: e?.kind === 'key' ? { pub: e.pub, nkh: e.nkh, auth: e.auth } : undefined,
        nonce: 0n,
      })
    }
    if (name !== 'summary') {
      await run(vault.copy(), { data, from: from === undefined ? from : BigInt(from) }).catch(
        (err: WalletError) => {
          throw new CallRefused(pack(err.reason))
        }
      )
      return '0x'
    }
    const at = all.slice(0, Number(block))
    const { state, keystore, asp, nullifiers, deliveries } = vaultStateOf(Trees.of(at), at)
    return pack({
      state,
      keystore,
      approved: asp,
      spentCount: nullifiers.count,
      spentHash: nullifiers.running,
      deliveredHash: deliveries.running,
    })
  }

  const transport: Transport = async (method, params) => {
    seen.push(method)
    if (method === 'eth_getBlockByNumber') {
      const { log, time } = await vault.history()
      return { number: number(log.length), timestamp: number(Number(time)) }
    }
    if (method === 'eth_call') return read(params[0] as { data: string }, params[1] as string)
    if (method === 'eth_getTransactionReceipt') return receipts.get(params[0] as string) ?? null
    if (method !== 'eth_getLogs') throw new Error(method)
    const { address, fromBlock, toBlock } = params[0] as Record<string, string>
    const inside = (await log()).filter((e) => e.height >= +fromBlock && e.height <= +toBlock)
    return inside.flatMap((e) =>
      logsOf(e).map((x, i) => ({
        address,
        topics: [],
        data: pack(x),
        blockNumber: number(e.height),
        blockHash: '0x' + e.blockHash,
        transactionHash: '0x' + e.tx,
        logIndex: number(i),
      }))
    )
  }

  /** Puts the call in a block at once, accepted or not. */
  const send = async (call: Call): Promise<string> => {
    try {
      const { tx, height } = await run(vault, call)
      receipts.set('0x' + tx, { status: '0x1', blockNumber: number(height) })
      return tx
    } catch {
      const tx = receipts.size.toString(16).padStart(64, 'f')
      receipts.set('0x' + tx, { status: '0x0', blockNumber: '0x1' })
      return tx
    }
  }

  /** An account that signs its own transactions. */
  const as = (address: bigint) => ({
    address,
    send: (call: Call) => send({ ...call, from: address }),
  })

  const network = {
    identity: vault.identity,
    keystore: vault.identity.vault,
    startBlock: 1,
    readTag: 'latest' as const,
  }
  const connect = (change: Partial<ConstructorParameters<typeof ChainVault>[0]> = {}) =>
    new ChainVault({
      network,
      rpc: new Rpc(transport, 2),
      binding: jsonBinding,
      sender: { send },
      approvals: async () => published(),
      wait: { every: 1, times: 3 },
      ...change,
    })
  /** Approves through the chain, as the service's own command does. */
  const approve = async (leaf: bigint) => {
    leaves.push(leaf)
    await connect({ sender: as(publisher) }).publishApprovals(approvalSummary(leaves))
  }
  return { connect, transport, send, as, approve, leaves, seen, network }
}

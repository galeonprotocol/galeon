// SPDX-License-Identifier: GPL-3.0-or-later
// Accounts with ETH in front of the vault double, so that a person can pay for their own
// transaction. It checks each signature, charges the gas and takes each nonce once.
import { Transaction } from 'micro-eth-signer'
import { FEE_ORACLE } from '../../src/chain/account.js'
import { CallRefused, type Transport, hexAddress } from '../../src/chain/rpc.js'
import { ConnectionError } from '../../src/vault/vault.js'
import type { chainOver } from './chain.js'

type Chain = Pick<ReturnType<typeof chainOver>, 'send' | 'transport'>
const GAS = 500_000n
/** What the oracle's two functions are called with, by their first bytes. */
const L1_FEE = '0xf1c7a58b'
const OPERATOR_FEE = '0x275aedd2'
const hex = (x: bigint | number) => '0x' + x.toString(16)

export function withAccounts(chain: Chain, chainId: bigint) {
  const balances = new Map<bigint, bigint>()
  const nonces = new Map<bigint, number>()
  const names = new Map<string, unknown>()
  /** Transactions that reached a block, by who sent them. */
  const sent: bigint[] = []
  let losing: 'call' | 'answer' | undefined
  let price = 1_000_000_000n
  /** What Base charges on top of the gas. Without them, the chain has no oracle. */
  let extra: { l1: bigint; operator: bigint } | undefined
  /** What the oracle was last asked about, by function. */
  const priced: Record<string, bigint> = {}
  let failing: string | undefined
  let failsInBlock = false
  /** Transactions the node took and no block has yet. */
  let held: string[] | undefined
  const asked: string[] = []

  async function land(raw: string): Promise<string> {
    const tx = Transaction.fromHex(raw)
    const from = BigInt(tx.recoverSender().address)
    const { to, data, nonce, gasLimit, value } = tx.raw
    const { maxFeePerGas } = tx.raw as unknown as { maxFeePerGas: bigint }
    const balance = balances.get(from) ?? 0n
    if (Number(nonce) !== (nonces.get(from) ?? 0) || tx.raw.chainId !== chainId || value)
      throw new ConnectionError()
    // Its size without the signature is what the first fee depends on, and its gas the second.
    const unsigned = BigInt(raw.length / 2 - 1 - 67)
    if (extra && (priced[L1_FEE] < unsigned || priced[OPERATOR_FEE] < gasLimit))
      throw new ConnectionError()
    const more = extra ? extra.l1 + extra.operator : 0n
    if (balance < gasLimit * maxFeePerGas + more) throw new ConnectionError()
    nonces.set(from, Number(nonce) + 1)
    balances.set(from, balance - GAS * price - more)
    const hash = '0x' + tx.hash.replace(/^0x/, '')
    if (failsInBlock) {
      failsInBlock = false
      names.set(hash, { status: '0x0', blockNumber: '0x1' })
      return hash
    }
    const done = '0x' + (await chain.send({ to: BigInt(to), data, from }))
    names.set(hash, await chain.transport('eth_getTransactionReceipt', [done]))
    sent.push(from)
    return hash
  }

  const transport: Transport = async (method, params) => {
    const [first] = params as [string & { from: string; to: string; data: string }]
    const of = () => BigInt(first)
    asked.push(method)
    if (method === failing) {
      failing = undefined
      throw new ConnectionError()
    }
    if (method === 'eth_chainId') return hex(chainId)
    if (method === 'eth_gasPrice') return hex(price)
    if (method === 'eth_maxPriorityFeePerGas') return '0x1'
    if (method === 'eth_getBalance') return hex(balances.get(of()) ?? 0n)
    if (method === 'eth_getTransactionCount') {
      const waiting = params[1] === 'pending' ? (held?.length ?? 0) : 0
      return hex((nonces.get(of()) ?? 0) + waiting)
    }
    if (method === 'eth_call' && BigInt(first.to) === FEE_ORACLE) {
      if (!extra) return '0x'
      const fees: Record<string, bigint> = { [L1_FEE]: extra.l1, [OPERATOR_FEE]: extra.operator }
      const name = first.data.slice(0, 10)
      priced[name] = BigInt('0x' + first.data.slice(10))
      return '0x' + fees[name].toString(16).padStart(64, '0')
    }
    if (method === 'eth_estimateGas') {
      await chain.transport('eth_call', [first, 'latest'])
      return hex(GAS)
    }
    if (method === 'eth_getTransactionReceipt' && names.has(first)) return names.get(first)
    if (method !== 'eth_sendRawTransaction') return chain.transport(method, params)
    if (held) {
      held.push(first)
      throw new ConnectionError()
    }
    const lost = losing
    losing = undefined
    if (lost === 'call') throw new ConnectionError()
    const hash = await land(first)
    if (lost === 'answer') throw new ConnectionError()
    return hash
  }
  return {
    transport,
    sent,
    /** Every request, in order. */
    asked,
    /** The next request of this kind fails. */
    fail: (method: string) => void (failing = method),
    /** The next transaction gets into a block and fails there. */
    failNext: () => void (failsInBlock = true),
    price: (wei: bigint) => void (price = wei),
    charge: (l1: bigint, operator: bigint) => void (extra = { l1, operator }),
    /** The node takes transactions, doesn't answer and puts them in no block until `release`. */
    hold: () => void (held = []),
    release: async () => {
      const waiting = held ?? []
      held = undefined
      for (const raw of waiting) await land(raw).catch(() => {})
    },
    fund: (owner: bigint, value = 10n ** 18n) => void balances.set(owner, value),
    /** Loses the next transaction on its way, or only its answer. */
    lose: (what: typeof losing) => void (losing = what),
    /** The node refuses a call made by `from`. */
    refused: async (from: bigint, to: bigint, data: string) => {
      try {
        const call = { from: hexAddress(from), to: hexAddress(to), data }
        await chain.transport('eth_call', [call, 'latest'])
      } catch (err) {
        if (err instanceof CallRefused) return err.data
        throw err
      }
      return undefined
    },
  }
}

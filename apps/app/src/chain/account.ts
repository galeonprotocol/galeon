// SPDX-License-Identifier: GPL-3.0-or-later
// An account that pays for its own transactions: the organisation's in the scripts, and the
// person's own when they take a payment back in the open. Whoever has the key signs, not this file.
import type { OwnerCall, SignedCall } from '@galeon/wallet-core'
import { ConnectionError } from '../vault/vault.js'
import { type Call, type Transport, hexAddress } from './rpc.js'
import { NotSent, type Sender } from './sender.js'

export type SignCall = (call: OwnerCall, to: bigint) => SignedCall

export interface AccountOptions {
  readonly address: bigint
  readonly sign: SignCall
  readonly chain: bigint
  readonly transport: Transport
  /**
   * `pending` puts each transaction after the last one. `latest` gives it the same number as one that
   * isn't in a block yet, so only one of them can land and pay gas.
   */
  readonly after?: 'pending' | 'latest'
  /**
   * Most wei a transaction may cost. The node names the price, so without a limit it could spend all
   * the account has. With one, it is also checked that the account has enough.
   */
  readonly most?: bigint
}

const big = (x: unknown): bigint => {
  if (typeof x !== 'string' || !/^0x[0-9a-f]+$/i.test(x)) throw new Error('unexpected answer')
  return BigInt(x)
}

/**
 * Base also charges for writing a transaction on Ethereum, and may charge an operator fee. This
 * contract, which is part of every OP Stack chain, says how much. A chain without it answers
 * nothing. https://docs.base.org/specifications/transactions/network-fees
 */
export const FEE_ORACLE = 0x420000000000000000000000000000000000000fn
/** `getL1FeeUpperBound(uint256)`, from the bytes of an unsigned transaction. */
const L1_FEE = '0xf1c7a58b'
/** `getOperatorFee(uint256)`, from its gas. */
const OPERATOR_FEE = '0x275aedd2'
/** The most that everything but the data takes in an unsigned transaction. */
const OTHER_BYTES = 150n

export class Account implements Sender {
  readonly address: bigint
  #queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: AccountOptions) {
    this.address = options.address
  }

  /** One at a time, so that two calls never take the same nonce. */
  send(call: Call): Promise<string> {
    const result = this.#queue.then(() => this.#send(call))
    this.#queue = result.catch(() => {})
    return result
  }

  get #own(): string {
    return hexAddress(this.address)
  }

  async #send(call: Call): Promise<string> {
    const signed = await this.#prepare(call)
      .then((ready) => this.options.sign(ready, call.to))
      .catch((err: unknown) => {
        if (err instanceof NotSent) throw err
        if (err instanceof ConnectionError) throw new NotSent('offline')
        throw new NotSent(err instanceof Error ? err.message : 'unknown')
      })
    // Known before it leaves, so a lost answer doesn't lose the transaction.
    const tx = signed.tx.replace(/^0x/, '')
    await this.options.transport('eth_sendRawTransaction', [signed.raw]).catch(() => {
      throw new ConnectionError(true, tx)
    })
    return tx
  }

  async #prepare({ to, data }: Call): Promise<OwnerCall> {
    const { transport, after = 'pending' } = this.options
    const [chain, nonce, gas, price, tip] = await Promise.all([
      transport('eth_chainId', []),
      transport('eth_getTransactionCount', [this.#own, after]),
      transport('eth_estimateGas', [{ from: this.#own, to: hexAddress(to), data }]),
      transport('eth_gasPrice', []),
      transport('eth_maxPriorityFeePerGas', []),
    ])
    if (big(chain) !== this.options.chain) throw new Error('the endpoint is on another chain')
    const gasLimit = (big(gas) * 12n) / 10n
    const maxFeePerGas = big(price) * 2n + big(tip)
    await this.#afford(data, gasLimit, maxFeePerGas)
    return { data, nonce: big(nonce), gasLimit, maxFeePerGas, maxPriorityFeePerGas: big(tip) }
  }

  /** The node refuses a transaction if the balance doesn't cover the most it could cost. */
  async #afford(data: string, gasLimit: bigint, maxFeePerGas: bigint): Promise<void> {
    const { transport, most } = this.options
    if (most === undefined) return
    const bytes = BigInt(data.length / 2 - 1) + OTHER_BYTES
    const [held, l1, operator] = await Promise.all([
      transport('eth_getBalance', [this.#own, 'latest']),
      this.#fee(L1_FEE, bytes),
      this.#fee(OPERATOR_FEE, gasLimit),
    ])
    const balance = big(held)
    // Ethereum's price moves until the transaction lands.
    const cost = gasLimit * maxFeePerGas + (l1 * 5n) / 4n + operator
    if (cost > most) throw new NotSent('high price')
    if (cost > balance) throw new NotSent('no gas')
  }

  async #fee(name: string, amount: bigint): Promise<bigint> {
    const data = name + amount.toString(16).padStart(64, '0')
    const call = { to: hexAddress(FEE_ORACLE), data }
    const answer = await this.options.transport('eth_call', [call, 'latest'])
    return answer === '0x' ? 0n : big(answer)
  }
}

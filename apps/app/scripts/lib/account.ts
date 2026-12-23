// SPDX-License-Identifier: GPL-3.0-or-later
// A test account that signs and pays for transactions. Only for scripts: its key comes from the
// environment and never reaches the app.
import { Transaction, addr } from 'micro-eth-signer'
import { type Call, type Transport, hexAddress } from '../../src/chain/rpc.js'
import { NotSent, type Sender } from '../../src/chain/sender.js'
import { ConnectionError } from '../../src/vault/vault.js'

const big = (x: unknown): bigint => {
  if (typeof x !== 'string' || !/^0x[0-9a-f]+$/i.test(x)) throw new Error('unexpected answer')
  return BigInt(x)
}

export class Account implements Sender {
  readonly address: bigint
  readonly #key: string
  #queue: Promise<unknown> = Promise.resolve()

  constructor(
    key: string,
    private readonly chain: bigint,
    private readonly transport: Transport
  ) {
    this.#key = key
    this.address = BigInt(addr.fromPrivateKey(key))
  }

  /** One at a time, so that two calls never take the same nonce. */
  send(call: Call): Promise<string> {
    const result = this.#queue.then(() => this.#send(call))
    this.#queue = result.catch(() => {})
    return result
  }

  async #send(call: Call): Promise<string> {
    const signed = await this.#sign(call).catch((err: unknown) => {
      throw new NotSent(err instanceof Error ? err.message : 'unknown')
    })
    // Known before it leaves, so a lost answer doesn't lose the transaction.
    const tx = signed.hash.replace(/^0x/, '')
    await this.transport('eth_sendRawTransaction', [signed.toHex()]).catch(() => {
      throw new ConnectionError(true, tx)
    })
    return tx
  }

  async #sign({ to, data }: Call) {
    const from = hexAddress(this.address)
    const tx = { from, to: hexAddress(to), data }
    const [chain, nonce, gas, price, tip] = await Promise.all([
      this.transport('eth_chainId', []),
      this.transport('eth_getTransactionCount', [from, 'pending']),
      this.transport('eth_estimateGas', [tx]),
      this.transport('eth_gasPrice', []),
      this.transport('eth_maxPriorityFeePerGas', []),
    ])
    if (big(chain) !== this.chain) throw new Error('the endpoint is on another chain')
    return Transaction.prepare({
      to: addr.addChecksum(tx.to),
      value: 0n,
      data,
      chainId: this.chain,
      nonce: big(nonce),
      gasLimit: (big(gas) * 12n) / 10n,
      maxFeePerGas: big(price) * 2n + big(tip),
      maxPriorityFeePerGas: big(tip),
    }).signBy(this.#key)
  }
}

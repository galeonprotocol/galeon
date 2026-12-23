// SPDX-License-Identifier: GPL-3.0-or-later
// A plain test account that pays its own gas, without a paymaster. For tests only: calls sent at the
// same moment can take each other's nonce, and the cost leaves out the fee that Base pays to Ethereum.
import {
  type Address,
  type Hex,
  type PrivateKeyAccount,
  TransactionReceiptNotFoundError,
  keccak256,
} from 'viem'
import type { ChainClient } from './chain'
import { RelayError, errorText, reach, rpcCode } from './errors'
import { type Outcome, Rejected, type Sender } from './sender'

/** Errors of the call itself, such as no funds. Others may come after the node took it. */
const isRefusal = (code: number) => code <= -32000 && code >= -32003

export function createFundedSender(
  client: ChainClient,
  owner: PrivateKeyAccount,
  vault: Address
): Sender {
  async function outcome(id: Hex): Promise<Outcome | undefined> {
    try {
      const receipt = await client.getTransactionReceipt({ hash: id })
      return {
        success: receipt.status === 'success',
        transaction: id,
        cost: receipt.gasUsed * receipt.effectiveGasPrice,
      }
    } catch (error) {
      if (error instanceof TransactionReceiptNotFoundError) return undefined
      throw new RelayError('unavailable', 'chain')
    }
  }

  return {
    address: owner.address,
    expires: false,
    outcome,
    recover: outcome,
    check: async () => {},
    sequence: async () => undefined,

    async quote(data) {
      const [estimate, fees] = await reach('chain', () =>
        Promise.all([
          client.estimateGas({ account: owner.address, to: vault, data }),
          client.estimateFeesPerGas(),
        ])
      )
      const gas = (estimate * 12n) / 10n
      return {
        gas,
        maxCost: gas * fees.maxFeePerGas,
        async sign() {
          const nonce = await reach('chain', () =>
            client.getTransactionCount({ address: owner.address, blockTag: 'pending' })
          )
          const serializedTransaction = await owner.signTransaction({
            type: 'eip1559',
            chainId: client.chain.id,
            to: vault,
            data,
            gas,
            nonce,
            maxFeePerGas: fees.maxFeePerGas,
            maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
          })
          return {
            id: keccak256(serializedTransaction),
            since: 0,
            async broadcast() {
              try {
                await client.sendRawTransaction({ serializedTransaction })
              } catch (error) {
                if (/already (known|imported)/i.test(errorText(error))) return
                const code = rpcCode(error)
                if (code !== undefined && isRefusal(code)) throw new Rejected()
                throw new RelayError('unavailable', 'chain')
              }
            },
          }
        },
      }
    },
  }
}

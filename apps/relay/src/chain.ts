// SPDX-License-Identifier: GPL-3.0-or-later
import { type Address, type Chain, type Hex, createPublicClient, http } from 'viem'
import { RelayError, errorText, reach, rpcCode } from './errors'

export function connect(chain: Chain, rpcUrl: string) {
  return createPublicClient({
    chain,
    transport: http(rpcUrl, { timeout: 10_000, retryCount: 1 }),
    // Otherwise a contract could revert with a list of URLs (EIP-3668) and viem would fetch them.
    ccipRead: false,
  })
}

export type ChainClient = ReturnType<typeof connect>

const isRevert = (error: unknown) =>
  rpcCode(error) === 3 || /revert|out of gas|invalid opcode/i.test(errorText(error))

/** Runs the call against the latest block, without sending it. */
export async function simulate(
  client: ChainClient,
  call: { from: Address; to: Address; data: Hex; gas: bigint }
): Promise<void> {
  try {
    await client.call({ account: call.from, to: call.to, data: call.data, gas: call.gas })
  } catch (error) {
    if (isRevert(error)) throw new RelayError('would_revert')
    throw new RelayError('unavailable', 'chain')
  }
}

/** A call to an address without code succeeds and does nothing, so check that there is some. */
export async function checkVault(client: ChainClient, vault: Address): Promise<void> {
  const [chainId, code] = await reach('chain', () =>
    Promise.all([client.getChainId(), client.getCode({ address: vault })])
  )
  if (chainId !== client.chain.id || !code) throw new RelayError('unavailable', 'chain')
}

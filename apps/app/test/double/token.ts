// SPDX-License-Identifier: GPL-3.0-or-later
// The token's balances behind Multicall3, for tests. It uses viem and the ABIs that come with it, and
// none of the app's encoding.
import { createRequire } from 'node:module'

type Hex = `0x${string}`
interface Call {
  readonly target: Hex
  readonly allowFailure: boolean
  readonly callData: Hex
}
interface Viem {
  readonly erc20Abi: readonly object[]
  readonly multicall3Abi: readonly object[]
  decodeFunctionData(x: object): { functionName: string; args: readonly unknown[] }
  encodeFunctionResult(x: object): Hex
}
const relay = new URL('../../../relay/package.json', import.meta.url)
const { erc20Abi, multicall3Abi, ...viem } = createRequire(relay)('viem') as Viem

/** Multicall3's address, from its own site. */
export const MULTICALL = 0xca11bde05977b3631167028862be2a173976ca11n

/** Answers a call to Multicall3 that asks the token for balances, and nothing else. */
export function balancesAnswer(
  token: bigint,
  data: string,
  balanceOf: (account: bigint) => bigint
): { readonly answer: string; readonly asked: readonly bigint[] } {
  const { functionName, args } = viem.decodeFunctionData({ abi: multicall3Abi, data })
  if (functionName !== 'aggregate3') throw new Error(functionName)
  const asked = (args[0] as Call[]).map(({ target, callData }) => {
    const call = viem.decodeFunctionData({ abi: erc20Abi, data: callData })
    if (BigInt(target) !== token || call.functionName !== 'balanceOf') throw new Error('call')
    return BigInt(call.args[0] as Hex)
  })
  const result = asked.map((account) => ({
    success: true,
    returnData: viem.encodeFunctionResult({
      ...{ abi: erc20Abi, functionName: 'balanceOf', result: balanceOf(account) },
    }),
  }))
  return {
    answer: viem.encodeFunctionResult({ abi: multicall3Abi, functionName, result }),
    asked,
  }
}

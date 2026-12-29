// SPDX-License-Identifier: GPL-3.0-or-later
// Sends each call as an ERC-4337 user operation that a paymaster pays for.
//
// The relay's key is one EIP-7702 account on EntryPoint 0.8. Pimlico's bundler and paymaster both
// serve that version on Base Sepolia. For 0.9 only its bundler does.
import {
  type Address,
  type Chain,
  type Hex,
  type PrivateKeyAccount,
  type SignedAuthorization,
  concat,
  createClient,
  hexToBigInt,
  http,
  sliceHex,
  zeroHash,
} from 'viem'
import {
  type UserOperation,
  UserOperationReceiptNotFoundError,
  bundlerActions,
  entryPoint08Abi,
  entryPoint08Address,
  getUserOperationHash,
  paymasterActions,
  toSimple7702SmartAccount,
} from 'viem/account-abstraction'
import type { ChainClient } from './chain'
import { RelayError, type Source, reach, rpcCode } from './errors'
import { type Outcome, Rejected, type Sender, type Signed } from './sender'

type Operation = UserOperation<'0.8'>

/** Marks a delegated key in `factory`. Padded, because Pimlico's paymaster checks for 20 bytes. */
const DELEGATED_FACTORY: Hex = '0x7702000000000000000000000000000000000000'

/** The EIP-7769 error number for a call that reverts. */
const EXECUTION_REVERTED = -32521

/** Error numbers of EIP-7769 that mean the bundler didn't take the operation. */
const isRefusal = (code: number) => code === -32602 || (code <= -32500 && code >= -32599)

const connectBundler = (chain: Chain, url: string) =>
  // No retries, because each request is metered and the limits count what is asked here.
  createClient({ chain, transport: http(url, { timeout: 15_000, retryCount: 0 }) })
    .extend(bundlerActions)
    .extend(paymasterActions)

type Bundler = ReturnType<typeof connectBundler>

/** The most an operation can cost. The EntryPoint never charges the paymaster more. */
export function operationGas(op: Operation): bigint {
  return (
    op.callGasLimit +
    op.verificationGasLimit +
    op.preVerificationGas +
    (op.paymasterVerificationGasLimit ?? 0n) +
    (op.paymasterPostOpGasLimit ?? 0n)
  )
}

async function ask<T>(source: Source, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (rpcCode(error) === undefined) throw new RelayError('unavailable', source)
    if (rpcCode(error) === EXECUTION_REVERTED) throw new RelayError('would_revert', source)
    throw new RelayError('sponsor_refused', source)
  }
}

async function gasPrice(bundler: Bundler) {
  const prices = await ask('bundler', () =>
    bundler.request<{
      Method: 'pimlico_getUserOperationGasPrice'
      Parameters: []
      ReturnType: { fast: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } }
    }>({ method: 'pimlico_getUserOperationGasPrice', params: [] })
  )
  return {
    maxFeePerGas: hexToBigInt(prices.fast.maxFeePerGas),
    maxPriorityFeePerGas: hexToBigInt(prices.fast.maxPriorityFeePerGas),
  }
}

/** Blocks after signing in which an operation can still land. It covers 30 minutes on Base. */
const LANDS_WITHIN = 900n
/** Blocks in one search for events. Many nodes refuse long ranges. */
const SEARCH_BLOCKS = 100n

export interface SponsoredOptions {
  readonly client: ChainClient
  readonly owner: PrivateKeyAccount
  readonly vault: Address
  readonly bundlerUrl: string
  /** The paymaster's own policy, which limits spending on its side too. */
  readonly policyId: string
}

export async function createSponsoredSender(options: SponsoredOptions): Promise<Sender> {
  const { client, owner, vault, policyId } = options
  const bundler = connectBundler(client.chain, options.bundlerUrl)
  const account = await toSimple7702SmartAccount({ client, owner })
  const { address: implementation } = account.authorization
  const entryPointAddress = entryPoint08Address
  const chainId = client.chain.id
  const paymasterCall = { chainId, entryPointAddress, context: { sponsorshipPolicyId: policyId } }

  /** The first operation carries the delegation that turns the key into a smart account. */
  async function delegation(): Promise<SignedAuthorization | undefined> {
    const [code, nonce] = await reach('chain', () =>
      Promise.all([
        client.getCode({ address: owner.address }),
        client.getTransactionCount({ address: owner.address }),
      ])
    )
    if (code?.toLowerCase() === concat(['0xef0100', implementation]).toLowerCase()) return undefined
    return owner.signAuthorization({ chainId, address: implementation, nonce })
  }

  /** The first 192 bits choose the nonce channel and the last 64 count the calls in it. */
  const nonceKey = (channel: Hex) => hexToBigInt(sliceHex(channel, 0, 24))

  async function estimate(data: Hex, nonce: bigint): Promise<{ op: Operation; final: boolean }> {
    const [callData, signature, fees, authorization] = await Promise.all([
      account.encodeCalls([{ to: vault, data }]),
      account.getStubSignature(),
      gasPrice(bundler),
      delegation(),
    ])
    const draft = {
      sender: owner.address,
      nonce,
      callData,
      signature,
      ...fees,
      ...(authorization && {
        authorization,
        factory: DELEGATED_FACTORY,
        factoryData: '0x' as Hex,
      }),
    }
    const {
      isFinal = false,
      sponsor: _,
      ...stub
    } = await ask('paymaster', () => bundler.getPaymasterStubData({ ...draft, ...paymasterCall }))
    const gas = await ask('bundler', () =>
      bundler.estimateUserOperationGas({
        callGasLimit: 0n,
        verificationGasLimit: 0n,
        preVerificationGas: 0n,
        paymasterPostOpGasLimit: 0n,
        paymasterVerificationGasLimit: 0n,
        ...draft,
        ...stub,
        entryPointAddress,
      } as Parameters<typeof bundler.estimateUserOperationGas>[0])
    )
    return { op: { ...gas, ...draft, ...stub } as Operation, final: isFinal }
  }

  async function sponsorAndSign(draft: Operation, final: boolean): Promise<Signed> {
    // Only the paymaster and its signature are taken: the gas was already checked and held.
    const sponsorship = final
      ? undefined
      : await ask('paymaster', () => bundler.getPaymasterData({ ...draft, ...paymasterCall }))
    const op = {
      ...draft,
      ...(sponsorship && {
        paymaster: sponsorship.paymaster,
        paymasterData: sponsorship.paymasterData,
      }),
    } as Operation
    const [signature, height] = await Promise.all([
      account.signUserOperation(op),
      reach('chain', () => client.getBlockNumber({ cacheTime: 0 })),
    ])
    const id = getUserOperationHash({
      chainId,
      entryPointAddress,
      entryPointVersion: '0.8',
      userOperation: op,
    })
    return { id, since: Number(height), broadcast: () => broadcast({ ...op, signature }) }
  }

  async function broadcast(op: Operation): Promise<void> {
    try {
      await bundler.sendUserOperation({ ...op, entryPointAddress } as Parameters<
        typeof bundler.sendUserOperation
      >[0])
    } catch (error) {
      const code = rpcCode(error)
      if (code !== undefined && isRefusal(code)) throw new Rejected()
      throw new RelayError('unavailable', 'bundler')
    }
  }

  /** How the operation ended, if it landed between these blocks. */
  async function landed(id: Hex, fromBlock: bigint, toBlock: bigint): Promise<Outcome | undefined> {
    const [event] = await reach('chain', () =>
      client.getContractEvents({
        abi: entryPoint08Abi,
        address: entryPointAddress,
        eventName: 'UserOperationEvent',
        args: { userOpHash: id, sender: owner.address },
        fromBlock,
        toBlock,
        strict: true,
      })
    )
    if (!event) return undefined
    const { success, actualGasCost } = event.args
    return { success, transaction: event.transactionHash, cost: actualGasCost }
  }

  return {
    address: owner.address,
    expires: true,

    async check() {
      // A node that refuses this search would leave some calls without an answer later.
      const height = await reach('chain', () => client.getBlockNumber())
      const from = height < SEARCH_BLOCKS ? 0n : height - SEARCH_BLOCKS + 1n
      await landed(zeroHash, from, height)
      // Last, because the bundler meters it and a failed start is tried again.
      const supported = await reach('bundler', () => bundler.getSupportedEntryPoints())
      if (!supported.some((a) => a.toLowerCase() === entryPointAddress.toLowerCase()))
        throw new RelayError('unavailable', 'bundler')
    },

    async sequence(channel) {
      const nonce = await reach('chain', () =>
        client.readContract({
          abi: entryPoint08Abi,
          address: entryPointAddress,
          functionName: 'getNonce',
          args: [owner.address, nonceKey(channel)],
        })
      )
      return BigInt.asUintN(64, nonce)
    },

    async quote(data, channel, sequence) {
      const { op, final } = await estimate(data, (nonceKey(channel) << 64n) | sequence)
      const gas = operationGas(op)
      return { gas, maxCost: gas * op.maxFeePerGas, sign: () => sponsorAndSign(op, final) }
    },

    async outcome(id): Promise<Outcome | undefined> {
      try {
        const receipt = await bundler.getUserOperationReceipt({ hash: id })
        return {
          success: receipt.success,
          transaction: receipt.receipt.transactionHash,
          cost: receipt.actualGasCost,
        }
      } catch (error) {
        if (error instanceof UserOperationReceiptNotFoundError) return undefined
        throw new RelayError('unavailable', 'bundler')
      }
    },

    async recover(id, since) {
      const height = await reach('chain', () => client.getBlockNumber({ cacheTime: 0 }))
      const first = BigInt(since)
      for (let from = first; from < first + LANDS_WITHIN && from <= height; from += SEARCH_BLOCKS) {
        const to = from + SEARCH_BLOCKS - 1n
        const outcome = await landed(id, from, to < height ? to : height)
        if (outcome) return outcome
      }
      return undefined
    },
  }
}

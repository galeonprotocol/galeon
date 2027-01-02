// SPDX-License-Identifier: GPL-3.0-or-later
// Questions to the node that the vault's history doesn't answer. Asking about one account or one
// block would tell the node whose wallet this is. So each question is about everyone, and the same
// for every person who opens the app on the same history.
import { type WalletEvent, latestKeys } from '@galeon/wallet-core'
import { ERC20, createContract } from 'micro-eth-signer/abi.js'
import { type Rpc, hexAddress } from '../chain/rpc.js'
import { ConnectionError } from '../vault/vault.js'

export interface PublicReads {
  /** What each account holds of the vault's token, at its own address. */
  balances(accounts: readonly bigint[]): Promise<readonly bigint[]>
  /** Time of a block, which has to be this one. */
  blockTime(block: Pick<WalletEvent, 'height' | 'blockHash'>): Promise<bigint>
}

/** Accounts in one call, so that no node finds it too long. */
const IN_ONE_CALL = 500
/** With more people than this it isn't asked, because asking about some of them would say more. */
export const MOST_ACCOUNTS = 2_000
/** The newest public returns whose time is asked for. */
export const MOST_TIMES = 50

/** Multicall3, which is at this address on Base and Base Sepolia. https://www.multicall3.com */
export const MULTICALL = 0xca11bde05977b3631167028862be2a173976ca11n
const multicall = createContract([
  {
    type: 'function',
    name: 'aggregate3',
    inputs: [
      {
        name: 'calls',
        type: 'tuple[]',
        components: [
          { name: 'target', type: 'address' },
          { name: 'allowFailure', type: 'bool' },
          { name: 'callData', type: 'bytes' },
        ],
      },
    ],
    outputs: [
      {
        name: 'returnData',
        type: 'tuple[]',
        components: [
          { name: 'success', type: 'bool' },
          { name: 'returnData', type: 'bytes' },
        ],
      },
    ],
  },
] as const)
const token = createContract(ERC20)

const toHex = (bytes: Uint8Array): string =>
  '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const toBytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.slice(2).match(/../g) ?? [], (b) => parseInt(b, 16))

/** The balances in an answer. One that is missing or cut short makes all of it worthless. */
function decode(answer: string, count: number): bigint[] {
  try {
    const all = multicall.aggregate3.decodeOutput(toBytes(answer))
    if (all.length !== count || !all.every((x) => x.success)) throw new Error('count')
    return all.map((x) => token.balanceOf.decodeOutput(x.returnData))
  } catch {
    throw new ConnectionError()
  }
}

export function publicReads(rpc: Rpc, tokenAddress: bigint): PublicReads {
  const target = hexAddress(tokenAddress)
  return {
    async balances(accounts) {
      const found: bigint[] = []
      for (let i = 0; i < accounts.length; i += IN_ONE_CALL) {
        const some = accounts.slice(i, i + IN_ONE_CALL)
        const calls = some.map((account) => ({
          ...{ target, allowFailure: false },
          callData: token.balanceOf.encodeInput(hexAddress(account)),
        }))
        const data = toHex(multicall.aggregate3.encodeInput(calls))
        found.push(...decode(await rpc.read({ to: MULTICALL, data }), some.length))
      }
      return found
    },
    async blockTime({ height, blockHash }) {
      const { hash, time } = await rpc.block(height)
      if (hash !== blockHash) throw new ConnectionError()
      return time
    },
  }
}

/** What `owner` holds at their own address. `undefined` if nobody can say without asking for them. */
export async function heldOutside(
  reads: PublicReads,
  log: readonly WalletEvent[],
  owner: bigint
): Promise<bigint | undefined> {
  const people = latestKeys(log).map((e) => e.owner)
  const mine = people.indexOf(owner)
  if (mine < 0 || people.length > MOST_ACCOUNTS) return undefined
  return (await reads.balances(people))[mine]
}

/**
 * Adds to `known` the times of the newest public returns, by block hash, whoever made them. They are
 * the only entries of an activity whose event has no time. Says whether any is new.
 */
export async function learnTimes(
  reads: PublicReads,
  log: readonly WalletEvent[],
  known: Map<string, bigint>
): Promise<boolean> {
  const returns = log.filter((e) => e.kind === 'exit' && e.time === 0n).slice(-MOST_TIMES)
  const before = known.size
  for (const e of returns) {
    if (known.has(e.blockHash)) continue
    // One that fails doesn't keep the others from theirs. The next read asks for it again.
    const time = await reads.blockTime(e).catch(() => undefined)
    if (time !== undefined) known.set(e.blockHash, time)
  }
  return known.size > before
}

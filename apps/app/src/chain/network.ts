// SPDX-License-Identifier: GPL-3.0-or-later
// Which network and which vault the app talks to. `deployment.ts` has the values. They are checked
// when the app is built, and trusted from then on: a vault can't vouch for itself.
import { type VaultIdentity, WalletError, vaultConfig } from '@galeon/wallet-core'
import type { BlockTag } from './rpc.js'

export interface Network {
  readonly identity: VaultIdentity
  /** Contract that keeps the owner records. */
  readonly keystore: bigint
  /** The vault's deployment block. Nothing before it matters. */
  readonly startBlock: number
  /** How settled a block must be before the app believes it. */
  readonly readTag: BlockTag
  readonly rpcUrl: string
  /** Most blocks the endpoint returns logs for in one call. */
  readonly logRange: number
  /** The approval service's public list of approved payments. */
  readonly approvalsUrl: string
  /** Where calls go to be paid for and sent. */
  readonly senderUrl: string
}

const refuse = (name: string): never => {
  throw new WalletError(`network ${name}`)
}

export const NETWORK_FIELDS = [
  'chain',
  'vault',
  'token',
  'keystore',
  'version',
  'configId',
  'startBlock',
  'readTag',
  'rpcUrl',
  'logRange',
  'approvalsUrl',
  'senderUrl',
] as const
export type NetworkField = (typeof NETWORK_FIELDS)[number]

/** Reads the fields of a deployment. Addresses and `configId` are hex with `0x`. */
export function parseNetwork(json: unknown): Network {
  const file = (json ?? {}) as Record<string, unknown>
  const text = (name: string, form: RegExp): string => {
    const value = file[name]
    return typeof value === 'string' && form.test(value) ? value : refuse(name)
  }
  const address = (name: string) => BigInt(text(name, /^0x[0-9a-f]{40}$/i))
  const count = (name: string, least: number): number => {
    const value = file[name]
    return Number.isSafeInteger(value) && Number(value) >= least ? Number(value) : refuse(name)
  }
  const url = (name: string) => text(name, /^(https:\/\/|http:\/\/localhost[:/]|\/)/)
  const config = vaultConfig({
    chain: BigInt(count('chain', 1)),
    vault: address('vault'),
    token: address('token'),
    version: BigInt(count('version', 1)),
  })
  return {
    identity: {
      ...config,
      configId: text('configId', /^0x[0-9a-f]{64}$/i)
        .slice(2)
        .toLowerCase(),
    },
    keystore: address('keystore'),
    startBlock: count('startBlock', 0),
    readTag: text('readTag', /^(latest|safe|finalized)$/) as BlockTag,
    rpcUrl: url('rpcUrl'),
    logRange: count('logRange', 1),
    approvalsUrl: url('approvalsUrl'),
    senderUrl: url('senderUrl'),
  }
}

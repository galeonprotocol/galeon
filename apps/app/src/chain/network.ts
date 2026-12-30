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

/**
 * The chains the app may be built for. Their money isn't real, as every screen says, so a chain
 * goes here only if that is true of it.
 */
export const TEST_CHAINS: ReadonlyMap<number, string> = new Map([
  [84532, 'Base Sepolia'],
  [31337, 'a chain on this computer'],
])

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

const HOST = /^([a-z0-9-]+\.)+[a-z0-9-]+$/
const PAGE = 'https://page.invalid'

/** An `https` address, one on this computer, or a path on the app's own site. */
function isEndpoint(value: string): boolean {
  let url: URL
  try {
    url = value.startsWith('/') ? new URL(value, PAGE) : new URL(value)
  } catch {
    return false
  }
  if (url.username || url.password) return false
  // `//host` starts like a path and goes to another site.
  if (value.startsWith('/')) return url.origin === PAGE
  if (url.hostname === 'localhost') return /^https?:$/.test(url.protocol)
  return url.protocol === 'https:' && HOST.test(url.hostname)
}

/** Reads the fields of a deployment. Addresses and `configId` are hex with `0x`. */
export function parseNetwork(json: unknown): Network {
  const file = (json ?? {}) as Record<string, unknown>
  const text = (name: string, form: RegExp): string => {
    const value = file[name]
    return typeof value === 'string' && form.test(value) ? value : refuse(name)
  }
  const address = (name: string) => BigInt(text(name, /^0x[0-9a-f]{40}$/i)) || refuse(name)
  const count = (name: string, least: number): number => {
    const value = file[name]
    return Number.isSafeInteger(value) && Number(value) >= least ? Number(value) : refuse(name)
  }
  const url = (name: string) => {
    // Without the slashes, a browser would take `https:host` for a path of the app's own site.
    const value = text(name, /^(https?:\/\/|\/)[!-~]*$/)
    return isEndpoint(value) ? value : refuse(name)
  }
  const chain = count('chain', 1)
  if (!TEST_CHAINS.has(chain)) refuse('chain')
  const config = vaultConfig({
    chain: BigInt(chain),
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

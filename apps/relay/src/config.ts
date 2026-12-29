// SPDX-License-Identifier: GPL-3.0-or-later
// Reads the environment once, at start. A message names the variable and never its value.
import {
  type Abi,
  type Address,
  type Chain,
  type Hex,
  getAddress,
  isAddress,
  parseEther,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { baseSepolia, foundry } from 'viem/chains'
import type { FunctionRule } from './calls'
import type { ClientLimit } from './clients'

export type Environment = Readonly<Record<string, string | undefined>>

export type StoreConfig = { kind: 'memory' } | { kind: 'redis'; url: string; token: string }

export type SenderConfig =
  { kind: 'pimlico'; bundlerUrl: string; policyId: string } | { kind: 'funded' }

export interface Config {
  readonly chain: Chain
  readonly rpcUrl: string
  readonly vault: Address
  readonly abi: Abi
  readonly functions: readonly FunctionRule[]
  readonly origins: readonly string[]
  readonly privateKey: Hex
  readonly sender: SenderConfig
  readonly store: StoreConfig
  readonly maxGas: bigint
  readonly dayWei: bigint
  readonly requestsPerMinute: number
  readonly lookupsPerDay: number
  readonly clients?: ClientLimit
  readonly maxDataBytes: number
  readonly waitMs: number
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError'
  constructor(variable: string, problem: string) {
    super(`${variable} ${problem}`)
  }
}

/** Test networks only. A real network needs its own review first. */
const CHAINS: Readonly<Record<string, Chain>> = {
  [baseSepolia.id]: baseSepolia,
  [foundry.id]: foundry,
}

/** Most that the counters can hold exactly is far above this. */
const MAX_DAY_WEI = parseEther('100')

function reader(env: Environment) {
  const text = (name: string): string => {
    const value = env[name]?.trim()
    if (!value) throw new ConfigError(name, 'is missing')
    return value
  }
  const check = <T>(name: string, problem: string, parse: (value: string) => T): T => {
    const value = text(name)
    try {
      return parse(value)
    } catch {
      throw new ConfigError(name, problem)
    }
  }
  const integer = (name: string, min: number, max: number) =>
    check(name, `must be a whole number from ${min} to ${max}`, (v) => wholeNumber(v, min, max))
  const url = (name: string) => check(name, 'must be an https URL', (v) => secureUrl(v).href)
  return { text, check, integer, url }
}

function wholeNumber(value: unknown, min: number, max: number): number {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max)
    throw new Error('out of range')
  return number
}

function secureUrl(value: string): URL {
  const url = new URL(value)
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw new Error('not https')
  return url
}

function origin(value: string): string {
  const url = secureUrl(value.trim())
  if (url.origin !== value.trim()) throw new Error('not an origin')
  return url.origin
}

function ether(value: unknown): bigint {
  if (typeof value !== 'string' || !/^\d+(\.\d{1,9})?$/.test(value)) throw new Error('not ETH')
  const wei = parseEther(value)
  if (wei <= 0n || wei > MAX_DAY_WEI) throw new Error('out of range')
  return wei
}

/** What a call can spend. A fixed list, because a misspelt kind would stop functions from sharing. */
const KINDS = ['nullifier', 'key']

function spentArguments(value: unknown): Record<string, string[]> {
  if (typeof value !== 'object' || value === null) throw new Error('not kinds')
  const kinds = Object.entries(value)
  const valid = ([kind, paths]: [string, unknown]) =>
    KINDS.includes(kind) &&
    Array.isArray(paths) &&
    paths.length > 0 &&
    paths.every((path) => typeof path === 'string')
  if (kinds.length === 0 || !kinds.every(valid)) throw new Error('not kinds')
  return Object.fromEntries(kinds)
}

function functionRules(value: string, dayWei: bigint): FunctionRule[] {
  const list: unknown = JSON.parse(value)
  if (!Array.isArray(list) || list.length === 0) throw new Error('not a list')
  const rules = list.map((item: Record<string, unknown>) => {
    const { name, once, callsPerMinute, quotesPerDay, callsPerDay, ethPerDay, ...rest } = item
    if (typeof name !== 'string' || Object.keys(rest).length > 0) throw new Error('unexpected')
    return {
      name,
      once: spentArguments(once),
      callsPerMinute: wholeNumber(callsPerMinute, 1, 10_000),
      quotesPerDay: wholeNumber(quotesPerDay, 1, 1_000_000),
      callsPerDay: wholeNumber(callsPerDay, 1, 1_000_000),
      dayWei: ether(ethPerDay),
    }
  })
  // Each paid call needs a quote first.
  if (rules.some((r) => r.callsPerDay > r.quotesPerDay)) throw new Error('more calls than quotes')
  // Within the total, one function can't use up what another one needs.
  if (rules.reduce((sum, r) => sum + r.dayWei, 0n) > dayWei) throw new Error('above the total')
  if (new Set(rules.map((r) => r.name)).size !== rules.length) throw new Error('repeated')
  return rules
}

function senderConfig(read: ReturnType<typeof reader>, chain: Chain): SenderConfig {
  const kind = read.text('RELAY_SENDER')
  if (kind === 'funded') return { kind }
  if (kind !== 'pimlico') throw new ConfigError('RELAY_SENDER', 'must be pimlico or funded')
  const key = encodeURIComponent(read.text('PIMLICO_API_KEY'))
  return {
    kind,
    bundlerUrl: `https://api.pimlico.io/v2/${chain.id}/rpc?apikey=${key}`,
    policyId: read.check('PIMLICO_POLICY_ID', 'must start with sp_', (v) => {
      if (!/^sp_\w+$/.test(v)) throw new Error('not a policy')
      return v
    }),
  }
}

/** Optional. One of the two settings without the other is a mistake. */
function clientLimit(
  env: Environment,
  read: ReturnType<typeof reader>,
  shared: number
): ClientLimit | undefined {
  const names = ['RELAY_CLIENT_HEADER', 'RELAY_CLIENT_REQUESTS_PER_MINUTE'] as const
  if (names.every((name) => !env[name]?.trim())) return undefined
  // Those say nothing about the client, so everyone would share one limit.
  const others = ['origin', 'content-type', 'set-cookie']
  return {
    header: read.check(names[0], 'must be the name of a header with an address', (v) => {
      if (!/^[a-z][a-z0-9-]*$/i.test(v) || others.includes(v.toLowerCase()))
        throw new Error('not a header')
      return v.toLowerCase()
    }),
    // More than everyone's limit together would do nothing.
    requestsPerMinute: read.integer(names[1], 1, shared),
  }
}

function storeConfig(read: ReturnType<typeof reader>): StoreConfig {
  const kind = read.text('RELAY_STORE')
  if (kind === 'memory') return { kind }
  if (kind !== 'redis') throw new ConfigError('RELAY_STORE', 'must be memory or redis')
  return { kind, url: read.url('RELAY_REDIS_URL'), token: read.text('RELAY_REDIS_TOKEN') }
}

export function readConfig(env: Environment): Config {
  const read = reader(env)
  const requestsPerMinute = read.integer('RELAY_REQUESTS_PER_MINUTE', 1, 100_000)
  const clients = clientLimit(env, read, requestsPerMinute)
  const chain = read.check('RELAY_CHAIN_ID', 'must be 84532 (Base Sepolia) or 31337', (v) => {
    const known = CHAINS[v]
    if (!known) throw new Error('unknown')
    return known
  })
  const dayWei = read.check('RELAY_ETH_PER_DAY', 'must be ETH, above 0 and up to 100', ether)
  return {
    chain,
    rpcUrl: read.url('RELAY_RPC_URL'),
    vault: read.check('RELAY_VAULT_ADDRESS', 'must be an address', (v) => {
      if (!isAddress(v) || BigInt(v) === 0n) throw new Error('not an address')
      return getAddress(v)
    }),
    abi: read.check('RELAY_VAULT_ABI', 'must be a JSON ABI', (v) => {
      const abi: unknown = JSON.parse(v)
      if (!Array.isArray(abi)) throw new Error('not a list')
      return abi as Abi
    }),
    functions: read.check(
      'RELAY_FUNCTIONS',
      'must be a JSON list of { name, once, callsPerMinute, quotesPerDay, callsPerDay, ethPerDay }, with once such as { "nullifier": ["path"] } or { "key": ["path"] }, no more callsPerDay than quotesPerDay, and ethPerDay adding up to RELAY_ETH_PER_DAY at most',
      (v) => functionRules(v, dayWei)
    ),
    origins: read.check('RELAY_ORIGINS', 'must be origins separated by commas', (v) =>
      v.split(',').map(origin)
    ),
    privateKey: read.check('RELAY_PRIVATE_KEY', 'must be a 32-byte hex key', (v) => {
      privateKeyToAccount(v as Hex)
      return v as Hex
    }),
    sender: senderConfig(read, chain),
    store: storeConfig(read),
    maxGas: BigInt(read.integer('RELAY_MAX_GAS', 100_000, 100_000_000)),
    dayWei,
    requestsPerMinute,
    lookupsPerDay: read.integer('RELAY_LOOKUPS_PER_DAY', 0, 1_000_000),
    ...(clients && { clients }),
    maxDataBytes: read.integer('RELAY_MAX_DATA_BYTES', 4, 131_072),
    waitMs: read.integer('RELAY_WAIT_SECONDS', 0, 60) * 1000,
  }
}

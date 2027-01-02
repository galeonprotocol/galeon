// SPDX-License-Identifier: GPL-3.0-or-later
// Reads the environment once, at start. A message names the variable and never its value.
import { TEST_CHAINS } from './vault.js'

export type Environment = Readonly<Record<string, string | undefined>>

export interface Config {
  readonly chain: number
  readonly vault: bigint
  readonly rpcUrl: string
  readonly folder: string
  /** Most blocks the node gives logs for in one request. */
  readonly logRange: number
  /** How many blocks to stay behind the newest one. */
  readonly blocksBehind: number
  readonly pollMs: number
  readonly port: number
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError'
  constructor(variable: string, problem: string) {
    super(`${variable} ${problem}`)
  }
}

function nodeUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const { protocol, hostname } = new URL(value)
  const local = hostname === 'localhost' || hostname === '127.0.0.1'
  return protocol === 'https:' || (local && protocol === 'http:')
}

export function readConfig(env: Environment): Config {
  const text = (name: string, problem: string, valid: (value: string) => boolean): string => {
    const value = env[name]?.trim()
    if (!value) throw new ConfigError(name, 'is missing')
    if (!valid(value)) throw new ConfigError(name, problem)
    return value
  }
  const integer = (name: string, min: number, max: number): number =>
    Number(
      text(
        name,
        `must be a whole number from ${min} to ${max}`,
        (v) => /^\d{1,9}$/.test(v) && Number(v) >= min && Number(v) <= max
      )
    )
  return {
    // Test networks only. A real network needs its own review first.
    chain: Number(
      text(
        'HISTORY_CHAIN_ID',
        'must be 84532 (Base Sepolia) or 31337',
        (v) => /^\d+$/.test(v) && TEST_CHAINS.has(Number(v))
      )
    ),
    vault: BigInt(
      text(
        'HISTORY_VAULT_ADDRESS',
        'must be an address',
        (v) => /^0x[0-9a-f]{40}$/i.test(v) && BigInt(v) !== 0n
      )
    ),
    rpcUrl: text('HISTORY_RPC_URL', 'must be an https URL', nodeUrl),
    folder: text('HISTORY_FOLDER', 'must be a folder', (v) => !v.includes('\0')),
    logRange: integer('HISTORY_LOG_RANGE', 1, 1_000_000),
    blocksBehind: integer('HISTORY_BLOCKS_BEHIND', 0, 1_000),
    pollMs: integer('HISTORY_POLL_SECONDS', 1, 3_600) * 1000,
    port: env.PORT?.trim() ? integer('PORT', 0, 65_535) : 8788,
  }
}

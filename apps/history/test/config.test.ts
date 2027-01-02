// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { expect, it } from 'vitest'
import { deployment } from '../../app/src/chain/deployment.js'
import { type Environment, readConfig } from '../src/config.js'

const example: Environment = parseEnv(
  readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
)

it('reads the example, which is the vault of the published app', () => {
  const config = readConfig(example)
  expect(config).toEqual({
    chain: deployment!.network.chain,
    vault: BigInt(deployment!.network.vault),
    rpcUrl: deployment!.network.rpcUrl,
    folder: './data',
    logRange: deployment!.network.logRange,
    blocksBehind: 5,
    pollMs: 30_000,
    port: 8788,
  })
  expect(readConfig({ ...example, PORT: undefined }).port).toBe(8788)
  const local = 'http://127.0.0.1:8545'
  expect(readConfig({ ...example, HISTORY_RPC_URL: local }).rpcUrl).toBe(local)
})

it('names what is missing or wrong, and never its value', () => {
  const wrong: [string, string[]][] = [
    ['HISTORY_CHAIN_ID', ['1', '8453', '0x1']],
    ['HISTORY_RPC_URL', ['secret', 'http://node.example/secret', 'ftp://localhost/secret']],
    ['HISTORY_VAULT_ADDRESS', ['0x12', '0x' + '0'.repeat(40), 'secret']],
    ['HISTORY_FOLDER', ['a\0b']],
    ['HISTORY_LOG_RANGE', ['0', '1000001', '1.5', '-1', 'secret']],
    ['HISTORY_BLOCKS_BEHIND', ['1001']],
    ['HISTORY_POLL_SECONDS', ['0', '3601']],
  ]
  for (const [name, values] of wrong) {
    for (const value of [undefined, ' ']) {
      expect(() => readConfig({ ...example, [name]: value })).toThrow(`${name} is missing`)
    }
    for (const value of values) {
      let said = ''
      try {
        readConfig({ ...example, [name]: value })
      } catch (err) {
        said = String(err)
      }
      expect(said).toMatch(new RegExp(`^ConfigError: ${name} must be`))
      expect(said).not.toContain('secret')
    }
  }
  expect(() => readConfig({ ...example, PORT: '70000' })).toThrow('PORT must be')
})

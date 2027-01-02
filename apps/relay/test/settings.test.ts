// SPDX-License-Identifier: GPL-3.0-or-later
// The two sets of limits that the README gives for the test vault, and what they cost at Pimlico.
import { readFileSync } from 'node:fs'
import { parseEther } from 'viem'
import { describe, expect, it } from 'vitest'
import { type Config, readConfig } from '../src/config'
import { createRelayHandler } from '../src/create'
import { TARGET } from './helpers'

const read = (path: string): unknown =>
  JSON.parse(readFileSync(`${import.meta.dirname}/${path}`, 'utf8'))
/** As the README's commands print it: text stays as it is, and lists go on one line. */
const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))

const usual = {
  RELAY_CHAIN_ID: '84532',
  RELAY_RPC_URL: 'https://base-sepolia-rpc.publicnode.com',
  RELAY_VAULT_ADDRESS: TARGET,
  RELAY_VAULT_ABI: text(read('../../../packages/vault-abi/GaleonVault.json')),
  RELAY_FUNCTIONS: text(read('../../../packages/vault-abi/relay-functions.json')),
  RELAY_ORIGINS: 'https://app.galeonprotocol.org',
  RELAY_PRIVATE_KEY: `0x${'12'.repeat(32)}`,
  RELAY_SENDER: 'pimlico',
  PIMLICO_API_KEY: 'pim_example',
  PIMLICO_POLICY_ID: 'sp_example',
  RELAY_STORE: 'memory',
  RELAY_MAX_GAS: '8000000',
  RELAY_ETH_PER_DAY: '0.01',
  RELAY_REQUESTS_PER_MINUTE: '60',
  RELAY_LOOKUPS_PER_DAY: '300',
  RELAY_MAX_DATA_BYTES: '8192',
  RELAY_WAIT_SECONDS: '25',
}
const demo = Object.entries(read('../settings/demo-day.json') as object).map(
  ([name, value]) => [name, text(value)] as const
)

/** The sum of the README, under "Metered requests". */
const credits = ({ functions, lookupsPerDay }: Config) =>
  functions.reduce((sum, f) => sum + f.quotesPerDay * 410 + f.callsPerDay * 800, 0) +
  lookupsPerDay * 10
const callsOf = ({ functions }: Config) =>
  Object.fromEntries(functions.map((f) => [f.name, f.callsPerDay]))

describe('the settings for the test vault', () => {
  it('are accepted, and cost what the README says', () => {
    const config = readConfig(usual)
    expect(() => createRelayHandler(config)).not.toThrow()
    expect(callsOf(config)).toEqual({ register: 6, withdraw: 6, publicReturn: 3 })
    expect(credits(config)).toBe(31_400)
  })

  it('change only four limits on a demo day', () => {
    expect(demo.map(([name]) => name)).toEqual([
      ...['RELAY_FUNCTIONS', 'RELAY_ETH_PER_DAY'],
      ...['RELAY_REQUESTS_PER_MINUTE', 'RELAY_LOOKUPS_PER_DAY'],
    ])
    const config = readConfig({ ...usual, ...Object.fromEntries(demo) })
    expect(() => createRelayHandler(config)).not.toThrow()
    expect(callsOf(config)).toEqual({ register: 40, withdraw: 40, publicReturn: 3 })
    expect(credits(config)).toBe(120_680)
    expect(config.dayWei).toBe(parseEther('0.045'))
  })

  it('cost what the README says for a day that changes to the demo and back', () => {
    const [before, after] = [
      readConfig(usual),
      readConfig({ ...usual, ...Object.fromEntries(demo) }),
    ]
    // Each start asks Pimlico once, and forgets what the day has used.
    const day = [before, after, before]
    expect(day.reduce((sum, set) => sum + credits(set) + 1, 0)).toBe(183_483)
    expect(day.reduce((sum, set) => sum + set.dayWei, 0n)).toBe(parseEther('0.065'))
  })

  it('keep what each function spends only once, and at least the money of each call', () => {
    const [before, after] = [
      readConfig(usual),
      readConfig({ ...usual, ...Object.fromEntries(demo) }),
    ]
    for (const [i, rule] of after.functions.entries()) {
      const old = before.functions[i]!
      expect([rule.name, rule.once]).toEqual([old.name, old.once])
      expect(rule.dayWei / BigInt(rule.callsPerDay)).toBeGreaterThanOrEqual(
        old.dayWei / BigInt(old.callsPerDay)
      )
    }
  })
})

// SPDX-License-Identifier: GPL-3.0-or-later
// The relay's settings for the vault, through the checks that the relay makes when it starts.
import { randomBytes } from 'node:crypto'
import abi from '@galeon/vault-abi/GaleonVault.json'
import functions from '../../../../packages/vault-abi/relay-functions.json'
import { describe, expect, it } from 'vitest'
import { hexAddress } from '../../src/chain/rpc.js'
import { encodeCall } from '../double/abi.js'

interface Config {
  readonly vault: string
  readonly abi: unknown
  readonly functions: unknown
  readonly maxDataBytes: number
}
interface Allowed {
  readonly onceKeys: readonly string[]
  readonly channel: string
}
interface RelayCode {
  readConfig(env: Record<string, string>): Config
  createCallFilter(
    vault: string,
    abi: unknown,
    rules: unknown,
    maxBytes: number
  ): (data: string) => Allowed
}
const relay = `${import.meta.dirname}/../../../relay/src`
const load = (name: string) => import(/* @vite-ignore */ `${relay}/${name}.ts`)
const { readConfig, createCallFilter }: RelayCode = {
  ...(await load('config')),
  ...(await load('calls')),
}

const env = {
  ...{ RELAY_CHAIN_ID: '84532', RELAY_RPC_URL: 'https://rpc.example', RELAY_STORE: 'memory' },
  ...{ RELAY_VAULT_ADDRESS: hexAddress(0x11n), RELAY_VAULT_ABI: JSON.stringify(abi) },
  ...{ RELAY_FUNCTIONS: JSON.stringify(functions), RELAY_ORIGINS: 'https://app.example' },
  ...{ RELAY_PRIVATE_KEY: '0x' + randomBytes(32).toString('hex'), RELAY_SENDER: 'funded' },
  // The other values of the relay's `.env.example`.
  ...{ RELAY_MAX_GAS: '8000000', RELAY_ETH_PER_DAY: '0.01', RELAY_REQUESTS_PER_MINUTE: '60' },
  ...{ RELAY_LOOKUPS_PER_DAY: '300', RELAY_MAX_DATA_BYTES: '8192', RELAY_WAIT_SECONDS: '25' },
}

const [ANA, NOBODY] = [hexAddress(5n), hexAddress(0n)]
const bytes = (n: number) => '0x' + 'ab'.repeat(n)
const free = { fee: 0n, feeRecipient: NOBODY, deadline: 9n }
const withdraw = (nullifier: bigint, amountOut = 30n) =>
  encodeCall('withdraw', {
    ...{ nullifier, commitment: 2n, roots: { state: 1n, keystore: 1n, approved: 1n } },
    terms: {
      shape: 257n,
      destination: ANA,
      amountOut,
      ...free,
      adapter: NOBODY,
      quoteId: bytes(32),
    },
    ...{ envelopes: [bytes(314)], proof: bytes(512) },
  })
const publicReturn = (nullifier: bigint) =>
  encodeCall('publicReturn', {
    nullifier,
    terms: { commitment: 2n, keystoreRoot: 1n, owner: ANA, value: 3n, label: 4n, ...free },
    ...{ signature: bytes(65), proof: bytes(512) },
  })
const register = (owner: bigint, nullifyingKeyHash = 1n) =>
  encodeCall('register', {
    ...{ owner: hexAddress(owner), nullifyingKeyHash, authDigest: 2n, viewingKey: bytes(32) },
    ...{ nonce: 0n, deadline: 9n, signature: bytes(65) },
  })

describe('the relay with the functions of this vault', () => {
  const { vault, abi: read, functions: rules, maxDataBytes } = readConfig(env)
  const filter = createCallFilter(vault, read, rules, maxDataBytes)

  it('pays for one spend of a note, whichever function spends it', () => {
    const [one, again, returned] = [withdraw(7n), withdraw(7n, 5n), publicReturn(7n)].map(filter)
    expect(one.onceKeys).toHaveLength(1)
    expect([again.channel, returned.channel]).toEqual([one.channel, one.channel])
    expect(filter(withdraw(8n)).channel).not.toBe(one.channel)
  })

  it('pays for one registration of an owner, which blocks no note', () => {
    expect(filter(register(7n)).channel).toBe(filter(register(7n, 6n)).channel)
    expect(filter(register(8n)).channel).not.toBe(filter(register(7n)).channel)
    expect(filter(register(7n)).channel).not.toBe(filter(withdraw(7n)).channel)
  })

  it('pays for nothing else', () => {
    const terms = { funder: ANA, commitment: 1n, value: 1n, ...free }
    const record = { envelope: bytes(314), approvalsRecord: bytes(314), proof: bytes(512) }
    const others = [
      encodeCall('deposit', { terms, ...record }),
      encodeCall('publishApprovals', { root: 1n, size: 1n }),
    ]
    for (const data of others) expect(() => filter(data)).toThrow('call_not_allowed')
  })
})

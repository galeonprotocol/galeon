// SPDX-License-Identifier: GPL-3.0-or-later
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { parseEther } from 'viem'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Environment, readConfig } from '../src/config'
import { createRelayHandler } from '../src/create'
import { EXAMPLE_ABI, TARGET, join } from './helpers'

const KEY = `0x${'12'.repeat(32)}`
const FUNCTIONS = [
  {
    name: 'join',
    once: { key: ['name'] },
    callsPerMinute: 5,
    quotesPerDay: 9,
    callsPerDay: 4,
    ethPerDay: '0.01',
  },
]

const good: Environment = {
  RELAY_CHAIN_ID: '84532',
  RELAY_RPC_URL: 'https://rpc.example/key',
  RELAY_VAULT_ADDRESS: TARGET,
  RELAY_VAULT_ABI: JSON.stringify(EXAMPLE_ABI),
  RELAY_FUNCTIONS: JSON.stringify(FUNCTIONS),
  RELAY_ORIGINS: 'https://app.example, http://localhost:5173',
  RELAY_PRIVATE_KEY: KEY,
  RELAY_SENDER: 'pimlico',
  PIMLICO_API_KEY: 'pim_secret&x',
  PIMLICO_POLICY_ID: 'sp_quiet_whale',
  RELAY_STORE: 'redis',
  RELAY_REDIS_URL: 'https://redis.example',
  RELAY_REDIS_TOKEN: 'redis-secret',
  RELAY_MAX_GAS: '8000000',
  RELAY_ETH_PER_DAY: '0.05',
  RELAY_REQUESTS_PER_MINUTE: '60',
  RELAY_LOOKUPS_PER_DAY: '300',
  RELAY_MAX_DATA_BYTES: '8192',
  RELAY_WAIT_SECONDS: '25',
}

describe('the configuration', () => {
  it('is read from the environment', () => {
    expect(readConfig(good)).toMatchObject({
      chain: { id: 84532 },
      origins: ['https://app.example', 'http://localhost:5173'],
      functions: [
        {
          name: 'join',
          once: { key: ['name'] },
          callsPerMinute: 5,
          quotesPerDay: 9,
          callsPerDay: 4,
          dayWei: parseEther('0.01'),
        },
      ],
      sender: {
        kind: 'pimlico',
        bundlerUrl: 'https://api.pimlico.io/v2/84532/rpc?apikey=pim_secret%26x',
        policyId: 'sp_quiet_whale',
      },
      store: { kind: 'redis', url: 'https://redis.example/', token: 'redis-secret' },
      maxGas: 8_000_000n,
      dayWei: parseEther('0.05'),
      waitMs: 25_000,
    })
    const small = readConfig({ ...good, RELAY_SENDER: 'funded', RELAY_STORE: 'memory' })
    expect(small).toMatchObject({ sender: { kind: 'funded' }, store: { kind: 'memory' } })
  })

  it.each(Object.keys(good))('needs %s', (name) => {
    expect(() => readConfig({ ...good, [name]: ' ' })).toThrow(`${name} is missing`)
  })

  it('refuses a limit by client above the one for everyone', () => {
    const env = { ...good, RELAY_CLIENT_HEADER: 'x-real-ip' }
    expect(() => readConfig({ ...env, RELAY_CLIENT_REQUESTS_PER_MINUTE: '61' })).toThrow('to 60')
  })

  it('takes the limit by client whole or not at all', () => {
    const header = 'RELAY_CLIENT_HEADER'
    const limit = 'RELAY_CLIENT_REQUESTS_PER_MINUTE'
    expect(readConfig(good).clients).toBeUndefined()
    const both = readConfig({ ...good, [header]: 'X-Real-IP', [limit]: '20' })
    expect(both.clients).toEqual({ header: 'x-real-ip', requestsPerMinute: 20 })
    expect(() => readConfig({ ...good, [header]: 'x-real-ip' })).toThrow(`${limit} is missing`)
    expect(() => readConfig({ ...good, [limit]: '20' })).toThrow(`${header} is missing`)
    for (const bad of ['x real ip', 'x-real-ip:', '---', 'Origin', 'content-type', 'set-cookie'])
      expect(() => readConfig({ ...good, [header]: bad, [limit]: '20' })).toThrow(header)
  })

  const rule = (change: object) => JSON.stringify([{ ...FUNCTIONS[0], ...change }])
  it.each([
    ['RELAY_CHAIN_ID', '8453'],
    ['RELAY_RPC_URL', 'http://rpc.example'],
    ['RELAY_RPC_URL', 'nonsense'],
    ['RELAY_VAULT_ADDRESS', '0x12'],
    ['RELAY_VAULT_ADDRESS', `0x${'00'.repeat(20)}`],
    ['RELAY_VAULT_ABI', '{}'],
    ['RELAY_VAULT_ABI', '['],
    ['RELAY_FUNCTIONS', '[]'],
    ['RELAY_FUNCTIONS', rule({ once: undefined })],
    ['RELAY_FUNCTIONS', rule({ once: 'name' })],
    ['RELAY_FUNCTIONS', rule({ once: ['name'] })],
    ['RELAY_FUNCTIONS', rule({ once: {} })],
    ['RELAY_FUNCTIONS', rule({ once: { key: [] } })],
    ['RELAY_FUNCTIONS', rule({ once: { key: 'name' } })],
    ['RELAY_FUNCTIONS', rule({ once: { nullifer: ['name'] } })],
    ['RELAY_FUNCTIONS', rule({ extra: 1 })],
    ['RELAY_FUNCTIONS', rule({ callsPerMinute: 0 })],
    ['RELAY_FUNCTIONS', rule({ callsPerMinute: 1.5 })],
    ['RELAY_FUNCTIONS', rule({ quotesPerDay: undefined })],
    ['RELAY_FUNCTIONS', rule({ callsPerDay: 0 })],
    ['RELAY_FUNCTIONS', rule({ callsPerDay: 10 })],
    ['RELAY_FUNCTIONS', rule({ ethPerDay: 0.01 })],
    ['RELAY_FUNCTIONS', rule({ ethPerDay: '0.06' })],
    ['RELAY_FUNCTIONS', JSON.stringify([...FUNCTIONS, ...FUNCTIONS])],
    [
      'RELAY_FUNCTIONS',
      JSON.stringify([1, 2, 3, 4, 5, 6].map((n) => ({ ...FUNCTIONS[0], name: `f${n}` }))),
    ],
    ['RELAY_ORIGINS', '*'],
    ['RELAY_ORIGINS', 'https://app.example/'],
    ['RELAY_ORIGINS', 'http://app.example'],
    ['RELAY_PRIVATE_KEY', '0x1234'],
    ['RELAY_SENDER', 'other'],
    ['PIMLICO_POLICY_ID', 'policy'],
    ['RELAY_STORE', 'disk'],
    ['RELAY_MAX_GAS', '-1'],
    ['RELAY_ETH_PER_DAY', '0'],
    ['RELAY_ETH_PER_DAY', '101'],
    ['RELAY_WAIT_SECONDS', '61'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => readConfig({ ...good, [name]: value })).toThrow(new RegExp(`^${name} must`))
  })

  it('never shows a value in an error', () => {
    try {
      readConfig({ ...good, RELAY_PRIVATE_KEY: 'my-secret-key' })
      expect.unreachable()
    } catch (error) {
      expect(String((error as Error).stack)).not.toContain('my-secret-key')
      expect((error as Error).cause).toBeUndefined()
    }
  })

  it('must name functions and arguments of the ABI', () => {
    const wrong = readConfig({ ...good, RELAY_FUNCTIONS: rule({ once: { key: ['nope'] } }) })
    expect(() => createRelayHandler(wrong)).toThrow('RELAY_FUNCTIONS')
  })
})

describe('starting', () => {
  it('pauses after a failed start and then tries again', async () => {
    let requests = 0
    const node = createServer((request, response) => {
      requests += 1
      request.resume()
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: '' } }))
    })
    await new Promise<void>((resolve) => node.listen(0, '127.0.0.1', resolve))
    const rpcUrl = `http://127.0.0.1:${(node.address() as AddressInfo).port}`
    const config = { ...readConfig({ ...good, RELAY_SENDER: 'funded' }), rpcUrl }
    const handler = createRelayHandler(config, () => {}, 300)
    const send = async () => {
      const response = await handler(
        new Request('https://relay.example/', {
          method: 'POST',
          headers: { origin: 'https://app.example', 'content-type': 'application/json' },
          body: JSON.stringify({ to: TARGET, data: join(1) }),
        })
      )
      return (await response.json()).error
    }
    try {
      expect(await send()).toBe('unavailable')
      const first = requests
      expect(first).toBeGreaterThan(0)
      for (let i = 0; i < 20; i++) expect(await send()).toBe('unavailable')
      expect(requests).toBe(first)
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(await send()).toBe('unavailable')
      expect(requests).toBeGreaterThan(first)
    } finally {
      node.closeAllConnections()
      node.close()
    }
  })
})

describe('the serverless entry', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })
  const load = async (env: Environment) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
    return (await import('../src/serverless')).default
  }

  it('exports a fetch handler', async () => {
    const response = await (await load(good)).fetch(new Request('https://relay.example/'))
    expect(response.status).toBe(403)
  })

  it('refuses to count in memory', async () => {
    await expect(load({ ...good, RELAY_STORE: 'memory' })).rejects.toThrow('RELAY_STORE')
  })
})

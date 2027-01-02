// SPDX-License-Identifier: GPL-3.0-or-later
// The whole relay against a local chain: the real EntryPoint 0.8, Pimlico's bundler and its
// paymaster contract. The target is a published token whose signed permits anyone may send once.
import {
  type Hex,
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  http,
  keccak256,
  numberToHex,
  parseAbiParameters,
  parseEther,
  parseSignature,
} from 'viem'
import { entryPoint08Abi, entryPoint08Address } from 'viem/account-abstraction'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { baseSepolia, foundry } from 'viem/chains'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect } from '../src/chain'
import type { Config } from '../src/config'
import { createRelayHandler } from '../src/create'
import { createFundedSender } from '../src/funded-sender'
import type { Handler } from '../src/handler'
import { createSponsoredSender } from '../src/sponsored-sender'
import { type LocalChain, startLocalChain } from './local-chain'
import { startMeteredProxy } from './metered-proxy'

const ORIGIN = 'https://app.example'
let chain: LocalChain
let client: ReturnType<typeof createPublicClient>

beforeAll(async () => {
  chain = await startLocalChain()
  client = createPublicClient({ chain: foundry, transport: http(chain.rpcUrl) })
}, 90_000)
afterAll(() => chain?.stop())

function configFor(overrides: Partial<Config> = {}): Config {
  return {
    chain: foundry,
    rpcUrl: chain.rpcUrl,
    vault: chain.target,
    abi: chain.abi,
    functions: [
      {
        name: 'permit',
        once: { thing: ['deadline'] },
        callsPerMinute: 100,
        quotesPerDay: 1_000,
        callsPerDay: 1_000,
        dayWei: parseEther('1'),
      },
    ],
    origins: [ORIGIN],
    privateKey: generatePrivateKey(),
    sender: { kind: 'pimlico', bundlerUrl: chain.bundlerUrl, policyId: 'sp_local' },
    store: { kind: 'memory' },
    maxGas: 2_000_000n,
    dayWei: parseEther('1'),
    requestsPerMinute: 1_000,
    lookupsPerDay: 100_000,
    maxDataBytes: 1_000,
    waitMs: 20_000,
    ...overrides,
  }
}

async function post(
  handler: Handler,
  body: object,
  path = '/'
): Promise<{ http: number; id?: Hex; transaction?: Hex; status?: string; error?: string }> {
  const request = new Request(`https://relay.example${path}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const response = await handler(request)
  return { http: response.status, ...((await response.json()) as object) }
}

let deadlines = 10n ** 12n
const spender = '0x00000000000000000000000000000000000000bb'

/** A person who holds nothing, and the permits they sign. */
function person() {
  const account = privateKeyToAccount(generatePrivateKey())
  deadlines += 1n
  const deadline = deadlines
  const permit = async (value: bigint, sentValue = value): Promise<Hex> => {
    const signature = await account.signTypedData({
      domain: {
        name: 'Uniswap V2',
        version: '1',
        chainId: foundry.id,
        verifyingContract: chain.target,
      },
      types: {
        Permit: [
          { name: 'owner', type: 'address' },
          { name: 'spender', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'nonce', type: 'uint256' },
          { name: 'deadline', type: 'uint256' },
        ],
      },
      primaryType: 'Permit',
      message: { owner: account.address, spender, value, nonce: 0n, deadline },
    })
    const { r, s, v } = parseSignature(signature)
    return encodeFunctionData({
      abi: chain.abi,
      functionName: 'permit',
      args: [account.address, spender, sentValue, deadline, Number(v), r, s],
    })
  }
  const allowance = () =>
    client.readContract({
      abi: chain.abi,
      address: chain.target,
      functionName: 'allowance',
      args: [account.address, spender],
    })
  return { address: account.address, deadline, permit, allowance }
}

const operationsOf = async (address: Hex) => {
  const events = await client.getContractEvents({
    address: entryPoint08Address,
    abi: entryPoint08Abi,
    eventName: 'UserOperationEvent',
    args: { sender: address },
    fromBlock: 0n,
  })
  return events.map((e) => e.args)
}

describe('with a paymaster', () => {
  it('lands a call while neither the person nor the relay has ETH', async () => {
    const config = configFor()
    const relay = privateKeyToAccount(config.privateKey).address
    const handler = createRelayHandler(config)
    const alice = person()
    const data = await alice.permit(5n)

    const result = await post(handler, { to: chain.target, data })
    expect(result).toMatchObject({ http: 200, status: 'done' })
    expect(await alice.allowance()).toBe(5n)
    const receipt = await client.getTransactionReceipt({ hash: result.transaction! })
    expect(receipt.status).toBe('success')
    expect(await client.getBalance({ address: relay })).toBe(0n)
    expect(await client.getBalance({ address: alice.address })).toBe(0n)
    expect(await post(handler, { id: result.id! }, '/status')).toEqual(result)

    const [operation, ...others] = await operationsOf(relay)
    expect(others).toHaveLength(0)
    expect(operation).toMatchObject({ userOpHash: result.id, success: true })
    expect(BigInt(operation!.paymaster!)).not.toBe(0n)

    // The account is delegated now, so the next call takes the shorter path.
    const bob = person()
    const second = await post(handler, { to: chain.target, data: await bob.permit(7n) })
    expect(second).toMatchObject({ http: 200, status: 'done' })
    expect(await bob.allowance()).toBe(7n)
  }, 60_000)

  it('pays once for copies, variants, and a relay that forgot', async () => {
    const config = configFor()
    const relay = privateKeyToAccount(config.privateKey).address
    // Two relays with the same key and separate memories, like two instances without a store.
    const handlers = [createRelayHandler(config), createRelayHandler(config)]
    const alice = person()
    const calls = await Promise.all([1n, 1n, 2n, 3n].map((value) => alice.permit(value)))
    await Promise.all(
      handlers.flatMap((h) => calls.map((data) => post(h, { to: chain.target, data })))
    )
    expect(await operationsOf(relay)).toHaveLength(1)

    const fresh = createRelayHandler(config)
    for (const data of calls)
      expect(await post(fresh, { to: chain.target, data })).toMatchObject({ error: 'already_sent' })
    expect(await operationsOf(relay)).toHaveLength(1)
  }, 60_000)

  it('pays for one of two functions that spend the same value', async () => {
    const functions = [
      {
        name: 'permit',
        once: { thing: ['deadline'] },
        callsPerMinute: 9,
        quotesPerDay: 1_000,
        callsPerDay: 1_000,
        dayWei: parseEther('0.5'),
      },
      // It would never revert, so only the shared value can stop it.
      {
        name: 'approve',
        once: { thing: ['value'] },
        callsPerMinute: 9,
        quotesPerDay: 1_000,
        callsPerDay: 1_000,
        dayWei: parseEther('0.5'),
      },
    ]
    const config = configFor({ functions })
    const relay = privateKeyToAccount(config.privateKey).address
    const alice = person()
    const first = { to: chain.target, data: await alice.permit(5n) }
    const second = {
      to: chain.target,
      data: encodeFunctionData({
        abi: chain.abi,
        functionName: 'approve',
        args: [spender, alice.deadline],
      }),
    }
    const handler = createRelayHandler(config)
    expect(await post(handler, first)).toMatchObject({ http: 200, status: 'done' })
    expect(await post(handler, second)).toMatchObject({ http: 409, error: 'already_sent' })
    // The EntryPoint's count says so too, to a relay that never saw the first one.
    const fresh = createRelayHandler(config)
    expect(await post(fresh, second)).toMatchObject({ http: 409, error: 'already_sent' })
    expect(await operationsOf(relay)).toHaveLength(1)
  }, 60_000)

  it('pays again for a call that reverted in its block, and not after it works', async () => {
    const functions = [
      {
        name: 'transfer',
        once: { thing: ['value'] },
        callsPerMinute: 9,
        quotesPerDay: 1_000,
        callsPerDay: 1_000,
        dayWei: parseEther('1'),
      },
    ]
    const config = configFor({ functions })
    const relay = privateKeyToAccount(config.privateKey).address
    const handler = createRelayHandler(config)
    const rpc = (method: string, ...params: unknown[]) =>
      client.request({ method: method as never, params: params as never })
    const setBalance = (value: bigint) => {
      const slot = keccak256(
        encodeAbiParameters(parseAbiParameters('address, uint256'), [relay, 1n])
      )
      return rpc('anvil_setStorageAt', chain.target, slot, numberToHex(value, { size: 32 }))
    }
    const transfer = (value: bigint) => ({
      to: chain.target,
      data: encodeFunctionData({
        abi: chain.abi,
        functionName: 'transfer',
        args: [spender, value],
      }),
    })
    await setBalance(100n)

    // The bundle waits for its block while the balance goes away.
    await rpc('evm_setIntervalMining', 0)
    let sending: ReturnType<typeof post>
    try {
      sending = post(handler, transfer(100n))
      const pool = async () => ((await rpc('txpool_status')) as { pending: Hex }).pending
      await expect.poll(pool, { timeout: 15_000 }).not.toBe('0x0')
      await setBalance(0n)
    } finally {
      await rpc('evm_setIntervalMining', 1)
    }
    const failed = await sending
    expect(failed).toMatchObject({ http: 200, status: 'reverted' })
    expect(await post(handler, transfer(100n))).toMatchObject({ error: 'would_revert' })

    await setBalance(200n)
    const done = await post(handler, transfer(100n))
    expect(done).toMatchObject({ http: 200, status: 'done' })
    expect(done.id).not.toBe(failed.id)
    expect(await post(handler, transfer(100n))).toEqual(done)
    expect((await operationsOf(relay)).map((o) => o.success)).toEqual([false, true])
  }, 60_000)

  it('sends calls of different people side by side', async () => {
    const handler = createRelayHandler(configFor())
    const people = Array.from({ length: 5 }, person)
    const bodies = await Promise.all(
      people.map(async (p) => ({ to: chain.target, data: await p.permit(1n) }))
    )
    // Until the account is delegated, the bundler takes one call at a time and refuses the rest.
    // They can be sent again, and from then on they go together.
    const early = await Promise.all(bodies.map((body) => post(handler, body)))
    expect(early.filter((r) => r.status === 'done').length).toBeGreaterThanOrEqual(1)
    for (const r of early) expect([undefined, 'sponsor_refused']).toContain(r.error)
    const results = await Promise.all(bodies.map((body) => post(handler, body)))
    for (const result of results) expect(result).toMatchObject({ http: 200, status: 'done' })
    for (const p of people) expect(await p.allowance()).toBe(1n)
  }, 60_000)

  it('refuses an altered amount, too much gas and an empty budget without sending', async () => {
    const alice = person()
    const altered = await alice.permit(5n, 6n)
    const good = await alice.permit(5n)
    const functions = [
      {
        name: 'permit',
        once: { thing: ['deadline'] },
        callsPerMinute: 9,
        quotesPerDay: 1_000,
        callsPerDay: 1_000,
        dayWei: 10n ** 9n,
      },
    ]
    for (const [overrides, data, error] of [
      [{}, altered, 'would_revert'],
      [{ maxGas: 150_000n }, good, 'too_much_gas'],
      [{ functions }, good, 'daily_limit'],
    ] as const) {
      const config = configFor(overrides)
      const result = await post(createRelayHandler(config), { to: chain.target, data })
      expect(result.error).toBe(error)
      expect(await operationsOf(privateKeyToAccount(config.privateKey).address)).toHaveLength(0)
    }
    expect(await alice.allowance()).toBe(0n)
  }, 60_000)

  it('finds an operation in the chain without the bundler', async () => {
    const config = configFor()
    const { id, transaction } = await post(createRelayHandler(config), {
      to: chain.target,
      data: await person().permit(5n),
    })
    const sender = await createSponsoredSender({
      client: connect(foundry, chain.rpcUrl),
      owner: privateKeyToAccount(config.privateKey),
      vault: chain.target,
      bundlerUrl: 'http://127.0.0.1:9',
      policyId: 'sp_local',
    })
    const found = await sender.recover(id!, 1)
    expect(found).toMatchObject({ success: true, transaction })
    expect(found!.cost).toBeGreaterThan(0n)
    expect(await sender.recover(`0x${'33'.repeat(32)}`, 1)).toBeUndefined()
    // A bundler that goes away between the start and a call.
    const quote = sender.quote(await person().permit(1n), `0x${'44'.repeat(32)}`, 0n)
    await expect(quote).rejects.toMatchObject({ code: 'unavailable', source: 'bundler' })
  }, 60_000)

  it('spends no more metered requests than its settings allow', async () => {
    const proxy = await startMeteredProxy(chain.bundlerUrl)
    try {
      const sender = { kind: 'pimlico', bundlerUrl: proxy.url, policyId: 'sp_local' } as const
      const functions = [
        {
          name: 'permit',
          once: { thing: ['deadline'] },
          callsPerMinute: 100,
          quotesPerDay: 3,
          callsPerDay: 1,
          dayWei: parseEther('1'),
        },
      ]
      const config = configFor({ sender, functions, lookupsPerDay: 5 })
      const call = async () => ({ to: chain.target, data: await person().permit(1n) })

      const small = createRelayHandler({ ...config, maxGas: 150_000n })
      const refused = await call()
      for (let i = 0; i < 5; i++)
        expect(await post(small, refused)).toMatchObject({ error: 'too_much_gas' })
      // One quote, and one credit for the check at start.
      expect(proxy.credits()).toBe(410 + 1)
      for (let i = 0; i < 4; i++) await post(small, await call())
      expect(proxy.credits()).toBe(2 * 410)

      const handler = createRelayHandler(config)
      const done = await post(handler, await call())
      expect(done).toMatchObject({ status: 'done' })
      const paid = proxy.credits() - 1
      expect(paid).toBeGreaterThanOrEqual(1_210 + 10)
      expect(paid).toBeLessThanOrEqual(1_210 + 5 * 10)
      for (let i = 0; i < 10; i++)
        expect(await post(handler, { id: done.id! }, '/status')).toEqual(done)
      expect(await post(handler, await call())).toMatchObject({ error: 'daily_limit' })
      expect(paid + proxy.credits()).toBe(1_210 + 5 * 10)
    } finally {
      proxy.stop()
    }
  }, 60_000)

  it('asks a metered question once, even when its answer is lost', async () => {
    const proxy = await startMeteredProxy(chain.bundlerUrl)
    try {
      const sender = { kind: 'pimlico', bundlerUrl: proxy.url, policyId: 'sp_local' } as const
      const handler = createRelayHandler(configFor({ sender, waitMs: 0 }), () => {})
      const call = async () => ({ to: chain.target, data: await person().permit(1n) })
      const answered = await post(handler, await call())
      for (const [method, answer] of [
        ['pimlico_getUserOperationGasPrice', 'unavailable'],
        ['pm_getPaymasterStubData', 'unavailable'],
        ['eth_estimateUserOperationGas', 'unavailable'],
        ['pm_getPaymasterData', 'unavailable'],
        ['eth_sendUserOperation', undefined],
      ] as const) {
        proxy.credits()
        proxy.lost.add(method)
        expect((await post(handler, await call())).error).toBe(answer)
        expect(proxy.methods.filter((m) => m === method)).toHaveLength(1)
        proxy.lost.clear()
      }
      proxy.credits()
      proxy.lost.add('eth_getUserOperationReceipt')
      await post(handler, { id: answered.id! }, '/status')
      expect(proxy.methods).toEqual(['eth_getUserOperationReceipt'])
    } finally {
      proxy.stop()
    }
  }, 60_000)

  it('learns from the bundler that a call reverts, if the chain changed after the simulation', async () => {
    const sender = await createSponsoredSender({
      client: connect(foundry, chain.rpcUrl),
      owner: privateKeyToAccount(generatePrivateKey()),
      vault: chain.target,
      bundlerUrl: chain.bundlerUrl,
      policyId: 'sp_local',
    })
    const altered = await person().permit(5n, 6n)
    const quote = sender.quote(altered, `0x${'11'.repeat(32)}`, 0n)
    await expect(quote).rejects.toMatchObject({ code: 'would_revert' })
  }, 30_000)

  it('is unavailable when the target has no code or the bundler is down', async () => {
    const data = await person().permit(5n)
    const nowhere = `0x${'dd'.repeat(20)}` as const
    const lines: string[] = []
    const empty = createRelayHandler(configFor({ vault: nowhere }), (line) => lines.push(line))
    expect(await post(empty, { to: nowhere, data })).toEqual({ http: 503, error: 'unavailable' })
    const sender = { kind: 'pimlico', bundlerUrl: 'http://127.0.0.1:9', policyId: 'sp_x' } as const
    const down = createRelayHandler(configFor({ sender }), (line) => lines.push(line))
    const answer = await post(down, { to: chain.target, data })
    expect(answer).toEqual({ http: 503, error: 'unavailable' })
    expect(lines).toEqual(['relay: unavailable (chain)', 'relay: unavailable (bundler)'])
  }, 60_000)
})

describe('with a funded test account', () => {
  const fund = (address: Hex) =>
    client.request({
      method: 'anvil_setBalance' as never,
      params: [address, numberToHex(parseEther('1'))] as never,
    })

  it('lands a call once and refuses what the account cannot pay', async () => {
    const config = configFor({ sender: { kind: 'funded' } })
    const relay = privateKeyToAccount(config.privateKey).address
    const handler = createRelayHandler(config)
    const alice = person()
    const body = { to: chain.target, data: await alice.permit(5n) }
    expect(await post(handler, body)).toMatchObject({ http: 502, error: 'sponsor_refused' })

    await fund(relay)
    const result = await post(handler, body)
    expect(result).toMatchObject({ http: 200, status: 'done', transaction: result.id })
    expect(await post(handler, body)).toEqual(result)
    expect(await alice.allowance()).toBe(5n)
    expect(await client.getTransactionCount({ address: relay })).toBe(1)
  }, 60_000)

  it('reports a call that reverts in its block', async () => {
    const owner = privateKeyToAccount(generatePrivateKey())
    await fund(owner.address)
    const sender = createFundedSender(connect(foundry, chain.rpcUrl), owner, chain.target)
    const alice = person()
    const quotes = await Promise.all(
      [1n, 2n].map(async (v) => sender.quote(await alice.permit(v), '0x', 0n))
    )
    const ids: Hex[] = []
    for (const quote of quotes) {
      const signed = await quote.sign()
      await signed.broadcast()
      await signed.broadcast()
      ids.push(signed.id)
    }
    await expect.poll(() => sender.outcome(ids[1]!), { timeout: 10_000 }).toBeDefined()
    expect(await sender.outcome(ids[0]!)).toMatchObject({ success: true })
    expect(await sender.outcome(ids[1]!)).toMatchObject({ success: false })
    expect((await sender.outcome(ids[1]!))!.cost).toBeGreaterThan(0n)
  }, 30_000)
})

// Skipped without a key, because it asks Pimlico itself. It has a call sponsored and never sends it.
const { PIMLICO_API_KEY: key, PIMLICO_POLICY_ID: policyId } = process.env
describe.skipIf(!key || !policyId)('with Pimlico on Base Sepolia', () => {
  it('prices and sponsors the first call of a new key', async () => {
    const weth = '0x4200000000000000000000000000000000000006'
    const sender = await createSponsoredSender({
      client: connect(baseSepolia, process.env.RELAY_RPC_URL ?? 'https://sepolia.base.org'),
      owner: privateKeyToAccount(generatePrivateKey()),
      vault: weth,
      bundlerUrl: `https://api.pimlico.io/v2/84532/rpc?apikey=${key}`,
      policyId: policyId!,
    })
    await sender.check()
    const data = encodeFunctionData({
      abi: chain.abi,
      functionName: 'approve',
      args: [spender, 1n],
    })
    const quote = await sender.quote(data, `0x${'22'.repeat(32)}`, 0n)
    expect(quote.gas).toBeGreaterThan(50_000n)
    expect(quote.maxCost).toBeGreaterThan(0n)
    await expect(quote.sign()).resolves.toHaveProperty('id')
  }, 60_000)
})

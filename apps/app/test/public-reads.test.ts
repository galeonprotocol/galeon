// SPDX-License-Identifier: GPL-3.0-or-later
// Money that went straight to a person's address. What matters is the answer, and that the question
// doesn't say who asks.
import type { KeyEvent, WalletEvent } from '@galeon/wallet-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/app/app.js'
import { Rpc, type Transport } from '../src/chain/rpc.js'
import { MOST_ACCOUNTS, heldOutside, publicReads } from '../src/wallet/public-reads.js'
import { chainOver } from './double/chain.js'
import { SimulatedVault } from './double/simulated-vault.js'
import { USDC, VAULT, prover, verify } from './setup.js'

afterEach(() => void vi.restoreAllMocks())

function node(bend: (real: Transport) => Transport = (real) => real) {
  let clock = 1_800_000_000
  const vault = new SimulatedVault({ identity: VAULT, verify, now: () => clock++ })
  const chain = chainOver(vault)
  const asked: string[] = []
  const transport = bend(async (method, params) => {
    asked.push(JSON.stringify([method, params]))
    return chain.transport(method, params)
  })
  const rpc = new Rpc(transport, 50)
  const reads = publicReads(rpc, VAULT.token)
  const person = async () => {
    const app = new App({ vault: chain.connect({ rpc }), prover, reads }, () => {})
    await app.create()
    return { app, owner: BigInt(app.address!) }
  }
  return { chain, asked, reads, person }
}
const settled = () => new Promise((done) => setTimeout(done, 20))
/** Only what the log needs to say who registered. */
const registered = (owners: readonly bigint[]) =>
  owners.map((owner) => ({ kind: 'key', owner }) as KeyEvent) as WalletEvent[]

describe('money at the own address', () => {
  it('is found, and is not in the balance', async () => {
    const { chain, person } = node()
    const [ana, luis] = [await person(), await person()]
    chain.sendStraight(ana.owner, 7n * USDC)
    for (const { app } of [ana, luis]) await app.check()
    await vi.waitFor(() => {
      expect(ana.app.state).toMatchObject({ outside: 7n * USDC, wallet: { balance: 0n } })
      expect(luis.app.state.outside).toBe(0n)
    })
  })

  it('is asked for in the same words by everyone', async () => {
    const { chain, person, asked } = node()
    const people = [await person(), await person(), await person()]
    const own = people.map(({ owner }) => owner)
    chain.sendStraight(own[1], USDC)
    const questions = []
    for (const { app } of people) {
      asked.length = 0
      await app.check()
      await settled()
      questions.push(asked.filter((x) => x.includes('eth_call')))
    }
    expect(questions[1]).toEqual(questions[0])
    expect(questions[2]).toEqual(questions[0])
    expect(chain.balancesAsked).toEqual([own, own, own])
    // No request names one of them alone.
    for (const one of questions.flat()) {
      const named = own.filter((x) => one.includes(x.toString(16).padStart(40, '0')))
      expect([0, own.length]).toContain(named.length)
    }
  })

  it('is asked for every five minutes, and a failure changes nothing', async () => {
    let fails = false
    const { chain, person } = node((real) => async (method, params) => {
      const to = (params[0] as { to?: string } | undefined)?.to
      if (fails && to?.startsWith('0xca11')) throw new Error('down')
      return real(method, params)
    })
    const { app, owner } = await person()
    chain.sendStraight(owner, USDC)
    let now = Math.ceil(performance.now())
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const look = async (later: number) => {
      now += later
      await app.check()
      await settled()
      return app.state.outside
    }
    await look(0)
    await vi.waitFor(() => expect(app.state.outside).toBe(USDC))
    chain.sendStraight(owner, USDC)
    expect(await look(299_000)).toBe(USDC)
    expect(chain.balancesAsked).toHaveLength(1)
    fails = true
    expect(await look(1_000)).toBe(USDC)
    expect(app.state.screen).toEqual({ name: 'home' })
    fails = false
    await look(300_000)
    await vi.waitFor(() => expect(app.state.outside).toBe(2n * USDC))
  })
})

describe('the question', () => {
  it('takes as many calls as it needs, and always names everyone', async () => {
    const { chain, reads } = node()
    const people = Array.from({ length: 1203 }, (_, i) => BigInt(i + 1))
    chain.sendStraight(1200n, 5n)
    expect(await heldOutside(reads, registered([...people, 7n]), 1200n)).toBe(5n)
    expect(chain.balancesAsked.map((x) => x.length)).toEqual([500, 500, 203])
    expect(chain.balancesAsked.flat()).toEqual(people)
  })

  it('is not asked if it would say more about the person', async () => {
    const { chain, reads } = node()
    const people = Array.from({ length: MOST_ACCOUNTS + 1 }, (_, i) => BigInt(i + 1))
    expect(await heldOutside(reads, registered(people), 1n)).toBeUndefined()
    expect(await heldOutside(reads, registered([1n, 2n]), 3n)).toBeUndefined()
    expect(await heldOutside(reads, [], 3n)).toBeUndefined()
    expect(chain.balancesAsked).toEqual([])
  })

  it('has no answer if the node sends another one', async () => {
    const { chain, reads } = node()
    const good = (await chain.transport('eth_call', [
      { to: '0xca11bde05977b3631167028862be2a173976ca11', data: await request(reads, chain) },
      'latest',
    ])) as string
    // The first word of each result says whether that call worked. It is the word with a 1.
    const failed = good.replace(/0{63}1(?=0{62}40)/, '0'.repeat(64))
    expect(failed).not.toBe(good)
    for (const answer of ['0x', '0x1234', good.slice(0, -64), failed]) {
      const bent = publicReads(new Rpc(async () => answer, 50), VAULT.token)
      await expect(bent.balances([1n, 2n])).rejects.toThrow('no connection')
    }
    // Good, but for two accounts.
    const other = publicReads(new Rpc(async () => good, 50), VAULT.token)
    await expect(other.balances([1n])).rejects.toThrow('no connection')
    expect(await other.balances([1n, 2n])).toEqual([0n, 0n])
  })
})

/** What the app sends to ask about two accounts. */
async function request(
  reads: ReturnType<typeof publicReads>,
  chain: ReturnType<typeof chainOver>
): Promise<string> {
  let data = ''
  const listening = new Rpc(async (method, params) => {
    data = (params[0] as { data: string }).data
    return chain.transport(method, params)
  }, 50)
  await publicReads(listening, VAULT.token).balances([1n, 2n])
  expect(await reads.balances([1n, 2n])).toEqual([0n, 0n])
  return data
}

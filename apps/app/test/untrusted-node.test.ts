// SPDX-License-Identifier: GPL-3.0-or-later
// A node that keeps what it is given, changes branch, mixes blocks or never finishes.
import { type ExitEvent, type WalletEvent, Trees, vaultStateOf } from '@galeon/wallet-core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { App } from '../src/app/app.js'
import { formatAddress } from '../src/app/format.js'
import { CallRefused, Rpc, type Transport, httpTransport, readJson } from '../src/chain/rpc.js'
import { NotSent } from '../src/chain/sender.js'
import { ConnectionError, DailyLimitError, type VaultHistory } from '../src/vault/vault.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { Withdrawal } from '../src/wallet/withdrawal.js'
import { ApprovalService, Organisation } from '../scripts/lib/organisation.js'
import { galeonVault } from '../src/chain/galeon-vault.js'
import { answer as encoded, callOf, readAnswer } from './double/abi.js'
import { chainOver } from './double/chain.js'
import { SimulatedVault } from './double/simulated-vault.js'
import { PAYER, SHOP, USDC, VAULT, deviceClock, prover, refusal, verify } from './setup.js'

beforeAll(() => deviceClock())
afterAll(() => void vi.useRealTimers())

type Answer = Record<string, unknown>

/** `bend` sits between the app and the node. Without it, the node is honest. */
async function network() {
  let clock = 1_800_000_000
  const vault = new SimulatedVault({ identity: VAULT, verify, now: () => clock++ })
  const chain = chainOver(vault)
  let bend: ((real: () => Promise<unknown>, ...to: Parameters<Transport>) => unknown) | undefined
  const rpc = new Rpc(async (...to) => {
    const real = () => chain.transport(...to)
    return bend ? bend(real, ...to) : real()
  }, 100)
  const honest = chain.connect({ sender: chain.as(PAYER) })
  const approvals = await ApprovalService.start(honest, chain.approve, [PAYER])
  const organisation = new Organisation(honest, prover, approvals, PAYER)
  const ana = await WalletSession.create(chain.connect({ rpc }), prover, newPhrase())
  const pay = async (value: bigint, owner = ana.owner) =>
    approvals.review(await organisation.pay(owner, value))
  return {
    ...{ vault, chain, rpc, approvals, ana, pay },
    wait: (seconds: number) => void (clock += seconds),
    through: (change: typeof bend) => void (bend = change),
  }
}

const nameOf = (method: string, params: readonly unknown[]): string | undefined =>
  method === 'eth_call' ? callOf((params[0] as { data: string }).data).name : undefined

/** An owner record with something in it changed. */
const record = (data: unknown, change: object) =>
  encoded('ownerRecord', { ...readAnswer('ownerRecord', data as string), ...change })

/** Puts another account's public exit of `nullifier` at the end of the history. */
function exitOf(read: VaultHistory, nullifier: bigint): VaultHistory {
  const own = { kind: 'exit', nullifier, height: read.log.length + 1, time: read.time }
  const exit = { ...read.log[0], ...own, tx: 'ab'.repeat(32), blockHash: 'ef'.repeat(32) }
  const log: WalletEvent[] = [...read.log, exit as unknown as ExitEvent]
  return { ...read, log, state: vaultStateOf(Trees.of(log), log) }
}

describe('a withdrawal', () => {
  it('is not shown to the node before it is sent', async () => {
    const { chain, rpc, ana, pay, through } = await network()
    await pay(USDC)
    const shown: string[] = []
    through((real, method, params) => {
      const name = nameOf(method, params)
      if (name) shown.push(name)
      // It keeps the call, to send it later, and says that the connection failed.
      if (name === 'withdraw') throw new ConnectionError()
      return real()
    })
    const send = vi.fn(async () => {
      throw new ConnectionError()
    })
    const [part] = await ana.plan('all')
    const { call } = await ana.prove(part, SHOP)
    const sent = chain.connect({ rpc, sender: { send } }).withdraw(call)
    await expect(sent).rejects.toEqual(new ConnectionError(true))
    expect(send).toHaveBeenCalledOnce()
    expect(shown).not.toContain('withdraw')
  })

  it('is not handed over once it is too late, and is proved again', async () => {
    const { vault, chain, pay, wait } = await network()
    const deadlines: bigint[] = []
    let busy = true
    const send = async (call: Parameters<typeof chain.send>[0]) => {
      const { name, args } = callOf(call.data)
      if (name !== 'withdraw') return chain.send(call)
      deadlines.push((args.terms as { deadline: bigint }).deadline)
      if (busy) throw new NotSent('too_large')
      return chain.send(call)
    }
    const luis = await WalletSession.create(
      chain.connect({ sender: { send } }),
      prover,
      newPhrase()
    )
    await pay(USDC, luis.owner)
    const withdrawal = await Withdrawal.plan(luis, 'all', SHOP)
    await expect(withdrawal.run(() => {})).rejects.toEqual(new NotSent('too_large'))
    wait(1900)
    busy = false
    await withdrawal.run(() => {})
    expect(vault.paidTo(SHOP)).toBe(USDC)
    expect(deadlines).toHaveLength(2)
    expect(deadlines[1]).toBeGreaterThan(deadlines[0] + 1800n)
  })
})

it('says that the service reached its limit for the day, until it takes the call', async () => {
  const { vault, chain, pay } = await network()
  let left = 0
  const send = async (call: Parameters<typeof chain.send>[0]) => {
    if (callOf(call.data).name === 'withdraw' && left-- < 1) throw new DailyLimitError()
    return chain.send(call)
  }
  const app = new App({ vault: chain.connect({ sender: { send } }), prover }, () => {})
  await app.create()
  await pay(USDC, BigInt(app.address!))
  await app.home()
  app.openWithdraw()
  await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
  // An earlier copy could still land, so it doesn't say that nothing went out.
  const none = { sent: 0n, amount: USDC, inPublic: false }
  expect(app.state.screen).toEqual({ name: 'stopped', problem: 'unknown', ...none, limited: true })
  left = 1
  await app.retry()
  expect(app.state.screen).toMatchObject({ name: 'done', amount: USDC })
  expect(vault.paidTo(SHOP)).toBe(USDC)
})

describe('a block that can still change', () => {
  /** A withdrawal that never landed, and the block the node calls final. */
  async function lost() {
    const net = await network()
    await net.pay(USDC)
    const [part] = await net.ana.plan('all')
    const prepared = await net.ana.prove(part, SHOP)
    let final = 0n
    const settle = (time: bigint, height?: number) => {
      final = time
      net.through(async (real, method, params) => {
        const answer = await real()
        if (method !== 'eth_getBlockByNumber' || params[0] !== 'finalized') return answer
        const number = height === undefined ? {} : { number: '0x' + height.toString(16) }
        return { ...(answer as Answer), ...number, timestamp: '0x' + final.toString(16) }
      })
    }
    return { ...net, prepared, settle }
  }

  it('does not make a withdrawal expire', async () => {
    const { ana, prepared, settle, wait } = await lost()
    const { deadline } = prepared.call
    wait(4000)
    settle(deadline - 1n)
    expect(await ana.outcome(prepared)).toBe('open')
    settle(deadline)
    expect(await ana.outcome(prepared)).toBe('expired')
  })

  it('does not make one expire against the clock of the device', async () => {
    const { ana, prepared, settle, wait } = await lost()
    const { deadline } = prepared.call
    wait(4000)
    settle(deadline)
    deviceClock(Number(deadline) - 1)
    expect(await ana.outcome(prepared)).toBe('open')
    deviceClock(Number(deadline))
    expect(await ana.outcome(prepared)).toBe('expired')
    deviceClock()
  })

  it('does not settle that the money went elsewhere', async () => {
    const { vault, ana, prepared, settle, wait } = await lost()
    const read = vault.history.bind(vault)
    vi.spyOn(vault, 'history').mockImplementation(async () =>
      exitOf(await read(), prepared.nullifier)
    )
    const { length } = (await vault.history()).log
    wait(4000)
    // Not even once its time has passed: the block that spent the note may go, and it may land.
    settle(prepared.call.deadline, length - 1)
    expect(await ana.outcome(prepared)).toBe('open')
    settle(prepared.call.deadline, length)
    expect(await ana.outcome(prepared)).toBe('spent')
  })

  it('is never mixed with the logs of another branch', async () => {
    const { chain, rpc, pay, through } = await network()
    await pay(USDC)
    let logs = false
    const at: unknown[] = []
    through(async (real, method, params) => {
      if (method === 'eth_getLogs') logs = true
      if (nameOf(method, params) === 'summary') at.push(params[1])
      const answer = (await real()) as Answer
      const moved = logs && method === 'eth_getBlockByNumber' && params[0] !== 'finalized'
      return moved ? { ...answer, hash: '0x' + '99'.repeat(32) } : answer
    })
    const mine = chain.connect({ rpc })
    await expect(mine.history()).rejects.toEqual(new ConnectionError())
    through(undefined)
    const { log } = await mine.history()
    // The summary is asked for by hash, and only if that block is still in the chain.
    const last = (await chain.connect().history()).log.findLast((e) => e.kind !== 'admit')!
    expect(log.at(-2)).toEqual(last)
    expect(at).toEqual([
      { blockHash: expect.stringMatching(/^0x[0-9a-f]{64}$/), requireCanonical: true },
    ])
  })

  it.each([false, true])(
    'is read again when the chain replaced it (more since: %s)',
    async (more) => {
      const { vault, chain, pay } = await network()
      await pay(USDC)
      const mine = chain.connect()
      await mine.history()
      const read = vault.history.bind(vault)
      vi.spyOn(vault, 'history').mockImplementation(async () => {
        const { log, ...rest } = await read()
        return { ...rest, log: log.map((e) => ({ ...e, blockHash: '77' + e.blockHash.slice(2) })) }
      })
      // Also when there is more to read since.
      if (more) await pay(USDC)
      const hashes = (await mine.history()).log.map((e) => e.blockHash.slice(0, 2))
      expect(new Set(hashes)).toEqual(new Set(['77']))
    }
  )

  it('is read from the start when the node is behind, on another branch', async () => {
    const { vault, chain, pay } = await network()
    await pay(USDC)
    const mine = chain.connect()
    expect((await mine.history()).log).toHaveLength(3)
    const other = new SimulatedVault({ identity: VAULT, verify, now: () => 1_800_000_000 })
    await WalletSession.create(other, prover, newPhrase())
    vi.spyOn(vault, 'history').mockImplementation(() => other.history())
    chain.leaves.length = 0
    const { log } = await mine.history()
    expect(log.map((e) => e.tx)).toEqual((await other.history()).log.map((e) => e.tx))
  })

  it('is only as new as the network file asks for', async () => {
    const { chain, rpc, pay, through } = await network()
    await pay(USDC)
    // Block 1 is final, block 2 is safe and block 3 is the latest.
    const heights: Record<string, string> = { finalized: '0x1', safe: '0x2' }
    through((real, method, params) => {
      const at = method === 'eth_getBlockByNumber' && heights[params[0] as string]
      return at ? chain.transport(method, [at, false]) : real()
    })
    const lengths = { finalized: 1, safe: 2, latest: 3 }
    for (const [readTag, length] of Object.entries(lengths)) {
      const settings = { ...chain.network, readTag: readTag as keyof typeof lengths }
      const { log, settled } = await chain.connect({ rpc, network: settings }).history()
      expect(log.filter((e) => e.kind !== 'admit')).toHaveLength(Math.min(length, 2))
      expect(settled.height).toBe(1)
    }
  })

  it('has to come in order', async () => {
    const { chain, rpc, through } = await network()
    const early = { finalized: { timestamp: '0xffffffffff' }, latest: { timestamp: '0x1' } }
    for (const [tag, change] of [...Object.entries(early), ['finalized', { number: '0x9' }]]) {
      through(async (real, _, params) =>
        params[0] === tag ? { ...((await real()) as Answer), ...(change as object) } : real()
      )
      await expect(chain.connect({ rpc }).history()).rejects.toEqual(new ConnectionError())
    }
  })
})

describe('the key a payment is sealed to', () => {
  it('has to be the one in the history, at the same block', async () => {
    const { vault, chain, rpc, approvals, ana, through } = await network()
    const other = await WalletSession.create(chain.connect(), prover, newPhrase())
    const theirs = await chain.connect().viewingKey(other.owner)
    const asked: unknown[] = []
    const paying = new Organisation(
      chain.connect({ rpc, sender: chain.as(PAYER) }),
      prover,
      approvals,
      PAYER
    )
    for (const swap of [
      { viewingKey: '0x' + theirs },
      { nullifyingKeyHash: 5n },
      { authDigest: 5n },
    ]) {
      through(async (real, method, params) => {
        const answer = await real()
        if (nameOf(method, params) !== 'ownerRecord') return answer
        asked.push(params[1])
        return record(answer, swap)
      })
      expect(await refusal(paying.pay(ana.owner, USDC))).toBe('owner record')
    }
    expect(asked).not.toContain('latest')
    // Nor can the node deny one, or make one up.
    through(async (real, method, params) =>
      nameOf(method, params) === 'ownerRecord'
        ? record(await real(), { registered: false })
        : real()
    )
    expect(await refusal(paying.pay(ana.owner, USDC))).toBe('owner record')
    through(undefined)
    expect(await refusal(paying.pay(5n, USDC))).toBe('unregistered')
    expect((await vault.history()).log.every((e) => e.kind === 'key')).toBe(true)
  })

  it('does not call a payment made while the reads stop before it', async () => {
    const { chain, rpc, approvals, ana, through } = await network()
    const settled = { ...chain.network, readTag: 'finalized' as const }
    const paying = new Organisation(
      chain.connect({ rpc, network: settled, sender: chain.as(PAYER) }),
      prover,
      approvals,
      PAYER
    )
    through(async (real, method, params) => {
      const answer = await real()
      const final = method === 'eth_getBlockByNumber' && params[0] === 'finalized'
      if (!final) return answer
      return chain.transport(method, ['0x1', false])
    })
    const tx = expect.stringMatching(/^[0-9a-f]{64}$/)
    await expect(paying.pay(ana.owner, USDC)).rejects.toMatchObject({ unanswered: true, tx })
  })
})

describe('a payment that was taken out in the open', () => {
  it('stays out when the node is far behind, and comes back when the chain drops it', async () => {
    const { vault, ana, pay, wait } = await network()
    await pay(USDC)
    const [{ nullifier }] = await ana.plan('all')
    const read = vault.history.bind(vault)
    const { time: old } = await read()
    wait(4000)
    const spy = vi.spyOn(vault, 'history')
    spy.mockImplementation(async () => exitOf(await read(), nullifier))
    expect((await ana.view()).balance).toBe(0n)
    spy.mockImplementation(async () => ({ ...(await read()), time: old }))
    expect((await ana.view()).balance).toBe(0n)
    spy.mockImplementation(read)
    expect((await ana.view()).balance).toBe(USDC)
  })
})

it('reads the same money whatever the case of the letters in its hex', async () => {
  const { chain, ana, pay } = await network()
  await pay(USDC)
  const upper = (x: unknown): unknown =>
    typeof x === 'string' && /^[0-9a-f]{64,}$/.test(x) ? x.toUpperCase() : x
  const binding = {
    ...galeonVault,
    decodeLog: (raw: Parameters<typeof galeonVault.decodeLog>[0]) => {
      const log = galeonVault.decodeLog(raw)
      if (!log) return log
      const loud = Object.fromEntries(Object.entries(log).map(([k, v]) => [k, upper(v)]))
      if (log.kind === 'keys') loud.keys = { ...log.keys, pub: log.keys.pub.toUpperCase() }
      return loud as unknown as typeof log
    },
  }
  const loud = chain.connect({ binding })
  expect((await loud.history()).log).toEqual((await chain.connect().history()).log)
  expect(await loud.payeeKey(ana.owner)).toMatch(/^[0-9a-f]{64}$/)
})

describe('a read', () => {
  const block = (number: number) => ({
    ...{ number: '0x' + number.toString(16), hash: '0x' + '11'.repeat(32), timestamp: '0x1' },
  })

  it('stops asking when its time is over', async () => {
    const { chain } = await network()
    let pages = 0
    let summary = (): Promise<unknown> => new Promise(() => {})
    const endless: Transport = async (method) => {
      if (method === 'eth_getBlockByNumber') return block(1_000_000)
      if (method !== 'eth_getLogs') return summary()
      pages++
      await new Promise((done) => setTimeout(done, 1))
      return []
    }
    const vault = chain.connect({ rpc: new Rpc(endless, 100), readTime: 50 })
    await expect(vault.history()).rejects.toEqual(new ConnectionError())
    const asked = pages
    expect(asked).toBeGreaterThan(0)
    await new Promise((done) => setTimeout(done, 60))
    expect(pages).toBe(asked)
    // Also when another part of the read failed long before.
    summary = async () => '0x'
    const other = chain.connect({ rpc: new Rpc(endless, 100), readTime: 60_000 })
    await expect(other.history()).rejects.toEqual(new ConnectionError())
    const last = pages
    await new Promise((done) => setTimeout(done, 60))
    expect(pages - last).toBeLessThan(3)
  })

  it('carries on from where the last one ran out of time', async () => {
    const { chain, pay } = await network()
    await pay(USDC)
    const { log } = await chain.connect().history()
    // The events are in the first blocks of a chain with many more, and the node is slow.
    const height = 20_000
    const hash = (n: number) => '0x' + n.toString(16).padStart(64, '0')
    const asked: number[] = []
    let late = 0
    const slow: Transport = async (method, params) => {
      const [first] = params as [string]
      if (method === 'eth_getBlockByNumber') {
        const n = first.startsWith('0x') ? Number(first) : height
        return { number: '0x' + n.toString(16), hash: hash(n), timestamp: '0x6b49d200' }
      }
      if (method === 'eth_call') {
        return chain.transport(method, [first, 'latest'])
      }
      const { fromBlock } = first as unknown as { fromBlock: string }
      asked.push(Number(fromBlock))
      await new Promise((done) => setTimeout(done, 4))
      return Number(fromBlock) < 100 ? chain.transport(method, params) : []
    }
    const mine = chain.connect({ rpc: new Rpc(slow, 100), readTime: 120 })
    let read: VaultHistory | undefined
    while (!read && late < 20) {
      read = await mine.history().catch((err: unknown) => {
        expect(err).toEqual(new ConnectionError())
        late++
        return undefined
      })
    }
    expect(late).toBeGreaterThan(0)
    expect(read?.log.map((e) => e.tx)).toEqual(log.map((e) => e.tx))
    // Each try got further, and asked again for no more than it had not kept.
    expect(asked.length).toBeLessThan(200 + 13 * late)
  })

  it('does not start with more requests than any vault needs', async () => {
    const { chain } = await network()
    const seen: string[] = []
    const far: Transport = async (method) => {
      seen.push(method)
      return method === 'eth_getBlockByNumber' ? block(2 ** 40) : '0x'
    }
    const vault = chain.connect({ rpc: new Rpc(far, 100) })
    await expect(vault.history()).rejects.toEqual(new ConnectionError())
    expect(seen).not.toContain('eth_getLogs')
  })

  it('is shared by all who ask while another one runs, and is never an older one', async () => {
    const { chain, pay } = await network()
    const mine = chain.connect()
    chain.seen.length = 0
    const first = mine.history()
    const rest = Promise.all([mine.history(), mine.history(), mine.history()])
    await pay(USDC)
    const [one, others] = [await first, await rest]
    expect(others[1]).toBe(others[0])
    expect(others[2]).toBe(others[0])
    expect(others[0]).not.toBe(one)
  })

  it('has no answer when the node refuses it, and says nothing about what was sent', async () => {
    const { chain, rpc, ana, pay, through } = await network()
    await pay(USDC)
    const run = await Withdrawal.plan(ana, 'all', SHOP)
    const refused = ['eth_getBlockByNumber', 'eth_getLogs', 'eth_call']
    for (const bad of refused) {
      through((real, method) => {
        if (method === bad) throw new CallRefused('0x12345678')
        return real()
      })
      await expect(chain.connect({ rpc }).history()).rejects.toEqual(new ConnectionError())
      if (bad === 'eth_call') await expect(run.run(() => {})).rejects.toEqual(new ConnectionError())
    }
  })

  it('goes on after one that failed', async () => {
    const { chain, rpc, through } = await network()
    const mine = chain.connect({ rpc })
    through(() => {
      throw new ConnectionError()
    })
    const [one, two] = [mine.history(), mine.history()]
    await expect(one).rejects.toThrow(ConnectionError)
    await expect(two).rejects.toThrow(ConnectionError)
    through(undefined)
    expect((await mine.history()).log).toHaveLength(1)
  })
})

describe('an answer over HTTP', () => {
  it('is dropped when it is too long, without reading the rest', async () => {
    let pulled = 0
    const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull: (to) => {
        pulled++
        to.enqueue(new Uint8Array(1000).fill(32))
      },
    })
    await expect(readJson(new Response(body), 5000)).rejects.toEqual(new ConnectionError())
    expect(pulled).toBeLessThan(10)
    expect(await readJson(new Response('{"a":[1]}'), 9)).toEqual({ a: [1] })
    await expect(readJson(new Response(null))).rejects.toThrow()
  })

  it('stops when the read does', async () => {
    const hanging = ((_: string, { signal }: RequestInit) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('stopped')))
      })) as unknown as typeof fetch
    const rpc = new Rpc(httpTransport('/', hanging), 10).until(AbortSignal.timeout(20))
    const start = performance.now()
    await expect(rpc.block('latest')).rejects.toEqual(new ConnectionError())
    expect(performance.now() - start).toBeLessThan(2000)
  })
})

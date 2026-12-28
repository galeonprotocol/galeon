// SPDX-License-Identifier: GPL-3.0-or-later
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CallReverted, NotSent, relaySender } from '../../src/chain/sender.js'
import { hasRelay, startRelays } from './real-relay.js'

const QUICK = { answer: 30_000, pause: 200, longest: 1_000, total: 40_000 }
const unknown = { name: 'ConnectionError', unanswered: true }

// Skipped only while apps/relay isn't in this repository yet, because it runs the relay's own code.
describe.skipIf(!hasRelay)('with the real relay on a local chain', () => {
  let net: Awaited<ReturnType<typeof startRelays>>
  beforeAll(async () => {
    net = await startRelays()
  }, 90_000)
  afterAll(() => net?.stop())
  afterEach(() => vi.restoreAllMocks())

  const landed = async (tx: string) => expect(await net.rpc.receipt(tx)).toMatchObject({ ok: true })

  it('sends a call, and a repeated one gives the same transaction', async () => {
    const relay = await net.open(20)
    const sender = relaySender(relay.url, QUICK, relay.asPage())
    const tx = await sender.send(net.approve(1n))
    await landed(tx)
    expect(await sender.send(net.approve(1n))).toBe(tx)
    expect(await relay.operations()).toEqual([true])
  })

  it('asks again when an answer is lost, and nothing is paid twice', async () => {
    const relay = await net.open(20)
    const page = relay.asPage()
    let lost = 0
    const losing: typeof fetch = async (...args) => {
      const response = await page(...args)
      if (lost++ === 0) throw new TypeError('the connection dropped')
      return response
    }
    await landed(await relaySender(relay.url, QUICK, losing).send(net.approve(2n)))
    expect(relay.seen.map((x) => x.status)).toEqual(['done', 'done'])
    expect(await relay.operations()).toEqual([true])
  })

  it('takes no refusal for final after an answer was lost', async () => {
    const relay = await net.open(20)
    let asked = 0
    const page: typeof fetch = async (...args) => {
      if (asked++ > 0) return relay.asPage('https://other.example')(...args)
      await relay.asPage()(...args)
      throw new TypeError('the connection dropped')
    }
    const sent = relaySender(relay.url, QUICK, page).send(net.approve(3n))
    await expect(sent).rejects.toMatchObject(unknown)
    expect(relay.seen.at(-1)?.error).toBe('origin_not_allowed')
    expect(await relay.operations()).toEqual([true])
  })

  it('follows a call that is still on its way', async () => {
    const relay = await net.open(0)
    await landed(await relaySender(relay.url, QUICK, relay.asPage()).send(net.approve(4n)))
    expect(relay.seen[0]).toMatchObject({ path: '/', status: 'pending' })
    expect(relay.seen.at(-1)).toMatchObject({ path: '/status', status: 'done' })
    expect(await relay.operations()).toEqual([true])
  })

  it('stops with nothing decided when a call stays on its way', async () => {
    const relay = await net.open(0)
    await net.transport('evm_setIntervalMining', [0])
    try {
      const sender = relaySender(relay.url, { ...QUICK, total: 2_000 }, relay.asPage())
      await expect(sender.send(net.approve(5n))).rejects.toMatchObject(unknown)
    } finally {
      await net.transport('evm_setIntervalMining', [1])
    }
    // The same call later finds what became of it.
    await landed(await relaySender(relay.url, QUICK, relay.asPage()).send(net.approve(5n)))
    expect(await relay.operations()).toEqual([true])
  })

  it('sends an expired call again, and it is paid once', async () => {
    const relay = await net.open(0)
    await net.transport('evm_setIntervalMining', [0])
    const now = Date.now
    let late = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now() + late)
    let sent: Promise<unknown>
    try {
      const sender = relaySender(relay.url, QUICK, relay.asPage())
      sent = sender.send(net.approve(6n)).catch((err: unknown) => err)
      await expect.poll(() => relay.seen.length, { timeout: 20_000 }).toBeGreaterThan(0)
      late = 16 * 60_000
      const expired = () => relay.seen.findIndex((x) => x.status === 'expired')
      await expect.poll(expired, { timeout: 10_000 }).toBeGreaterThan(0)
      const again = () => relay.seen.slice(expired()).some((x) => x.path === '/')
      await expect.poll(again, { timeout: 10_000 }).toBe(true)
    } finally {
      await net.transport('evm_setIntervalMining', [1])
    }
    // The first copy can still land. The relay then gives its transaction or says `already_sent`.
    const end = await sent
    if (typeof end === 'string') await landed(end)
    else {
      expect(end).toMatchObject(unknown)
      expect(relay.seen.at(-1)?.error).toBe('already_sent')
    }
    await expect.poll(relay.operations, { timeout: 10_000 }).toEqual([true])
  })

  it('believes the relay about a revert, because the transaction itself looks fine', async () => {
    const relay = await net.open(20)
    const sender = relaySender(relay.url, QUICK, relay.asPage())
    await relay.setBalance(100n)
    await net.transport('evm_setIntervalMining', [0])
    let sent: Promise<unknown>
    try {
      sent = sender.send(net.transfer(100n)).catch((err: unknown) => err)
      const pending = async () =>
        ((await net.transport('txpool_status', [])) as { pending: string }).pending
      await expect.poll(pending, { timeout: 20_000 }).not.toBe('0x0')
      await relay.setBalance(0n)
    } finally {
      await net.transport('evm_setIntervalMining', [1])
    }
    const failed = await sent
    expect(failed).toBeInstanceOf(CallReverted)
    await landed((failed as CallReverted).tx as string)
    expect(await relay.operations()).toEqual([false])
    // While it can't work, the relay only tries it.
    await expect(sender.send(net.transfer(100n))).rejects.toEqual(new CallReverted())
    await relay.setBalance(100n)
    await landed(await sender.send(net.transfer(100n)))
    expect(await relay.operations()).toEqual([false, true])
  })

  it('knows that nothing was sent only from the four codes that promise it', async () => {
    const relay = await net.open(20)
    const good = net.approve(7n)
    const refused = async (call: typeof good, origin?: string) =>
      relaySender(relay.url, QUICK, relay.asPage(origin)).send(call)
    const cases: [typeof good, string, string?][] = [
      [{ ...good, data: good.data + '0' }, 'bad_request'],
      [{ ...good, data: good.data + '00'.repeat(200) }, 'too_large'],
      [{ ...good, to: 5n }, 'call_not_allowed'],
      [{ ...good, data: '0x12345678' }, 'call_not_allowed'],
      [good, 'origin_not_allowed', 'https://other.example'],
    ]
    for (const [call, code, origin] of cases) {
      await expect(refused(call, origin)).rejects.toEqual(new NotSent(code))
    }
    expect(await relay.operations()).toEqual([])
  })
})

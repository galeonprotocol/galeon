// SPDX-License-Identifier: GPL-3.0-or-later
import { parseEther } from 'viem'
import { describe, expect, it } from 'vitest'
import { RelayError } from '../src/errors'
import { EXPIRES_MS, type Result } from '../src/relay'
import { Rejected } from '../src/sender'
import { MemoryStore } from '../src/store'
import { cappedFilter, filter, join, returnTicket, setup, ticket, useTwo } from './helpers'

const settle = (promises: Promise<unknown>[]) =>
  Promise.all(promises.map((p) => p.catch((e: RelayError) => e.code)))

describe('sending', () => {
  it('returns the transaction of a call that landed', async () => {
    const { relay, sender } = setup()
    const result = await relay.send(ticket(1n))
    expect(result).toEqual({ status: 'done', id: result.id, transaction: result.id })
    expect(sender.broadcasts).toHaveLength(1)
    expect(await relay.status(result.id)).toEqual(result)
  })

  it('never asks for a sponsorship when the call would revert', async () => {
    const { relay, sender } = setup({
      simulate: async () => {
        throw new RelayError('would_revert')
      },
    })
    await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'would_revert' })
    expect(sender.signed).toBe(0)
  })

  it('never asks for a sponsorship above the gas limit', async () => {
    const { relay, sender } = setup()
    sender.gas = 1_000_001n
    await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'too_much_gas' })
    expect(sender.signed).toBe(0)
  })

  it('reports a call that reverted in its block', async () => {
    const { relay, sender } = setup()
    sender.success = false
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'reverted' })
  })

  it('refuses a status lookup for a hash it did not make', async () => {
    const { relay } = setup()
    await expect(relay.status(`0x${'11'.repeat(32)}`)).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('paying once', () => {
  it('answers a copy with the first transaction when that made the copy revert', async () => {
    let simulations = 0
    let first: Promise<Result> | undefined
    const { relay } = setup({
      simulate: async () => {
        simulations += 1
        if (simulations > 1) return
        // While the copy is being simulated, the first one lands.
        first = relay.send(ticket(1n))
        await first
        throw new RelayError('would_revert')
      },
    })
    const copy = await relay.send(ticket(1n))
    expect(copy).toEqual(await first)
    expect(copy.status).toBe('done')
  })

  it('refuses when the store lost only the details of an earlier call', async () => {
    const { relay, sender, store } = setup()
    sender.expires = false
    const { id } = await relay.send(ticket(1n))
    await store.delete(`id:${id}`)
    for (const data of [ticket(1n), returnTicket(1n)])
      await expect(relay.send(data)).rejects.toMatchObject({ code: 'already_sent' })
  })

  it('answers a repeated call with the first transaction', async () => {
    const { relay, sender } = setup()
    const first = await relay.send(ticket(1n))
    expect(await relay.send(ticket(1n))).toEqual(first)
    expect(sender.broadcasts).toHaveLength(1)
  })

  it('pays one of many copies sent at once', async () => {
    const { relay, sender } = setup()
    await settle(Array.from({ length: 20 }, () => relay.send(ticket(1n))))
    expect(sender.broadcasts).toHaveLength(1)
  })

  it('pays one of many different calls that spend the same ticket', async () => {
    const { relay, sender } = setup()
    const results = await settle(
      Array.from({ length: 20 }, (_, i) => relay.send(ticket(1n, 1n, `0x${'00'.repeat(i)}`)))
    )
    expect(sender.broadcasts).toHaveLength(1)
    expect(results.filter((r) => r === 'in_progress')).toHaveLength(19)
    await expect(relay.send(ticket(1n, 9n))).rejects.toMatchObject({ code: 'already_sent' })
  })

  it('pays once when the store forgets everything', async () => {
    const { relay, sender, now } = setup()
    await relay.send(ticket(1n))
    const later = setup({ sender, store: new MemoryStore(now) })
    await expect(later.relay.send(ticket(1n))).rejects.toMatchObject({ code: 'already_sent' })
    expect(sender.landed).toBe(1)
  })

  it('gives a pending call its hash and sends no other', async () => {
    const { relay, sender } = setup()
    sender.mines = false
    const first = await relay.send(ticket(1n))
    expect(first.status).toBe('pending')
    expect(await relay.send(ticket(1n))).toEqual(first)
    await expect(relay.send(ticket(1n, 2n))).rejects.toMatchObject({ code: 'in_progress' })
    expect(sender.broadcasts).toHaveLength(1)
    sender.mine()
    expect(await relay.status(first.id)).toMatchObject({ status: 'done' })
  })

  it('sends again when a call never landed, in the same place in the count', async () => {
    const { relay, sender, clock } = setup()
    sender.mines = false
    const first = await relay.send(ticket(1n))
    clock.now += EXPIRES_MS + 1
    expect(await relay.status(first.id)).toMatchObject({ status: 'expired' })
    await relay.send(ticket(1n))
    // The count alone says so. A node that refuses to search its logs can't lock anyone out.
    expect(sender.recoveries).toBe(0)
    expect(sender.broadcasts.map((b) => b.sequence)).toEqual([0n, 0n])
    sender.mine()
    expect(sender.landed).toBe(1)
  })

  it('never sends again on an account whose calls do not expire', async () => {
    const { relay, sender, clock } = setup()
    sender.expires = false
    sender.mines = false
    const first = await relay.send(ticket(1n))
    clock.now += EXPIRES_MS + 1
    expect(await relay.send(ticket(1n))).toEqual(first)
    expect(sender.broadcasts).toHaveLength(1)
  })

  it('finds a call in the chain when the bundler has forgotten it', async () => {
    const { relay, sender, clock } = setup()
    sender.remembers = false
    const first = await relay.send(ticket(1n))
    expect(first.status).toBe('pending')
    clock.now += EXPIRES_MS + 1
    expect(await relay.status(first.id)).toMatchObject({ status: 'done', transaction: first.id })
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done', id: first.id })
    await expect(relay.send(ticket(1n, 2n))).rejects.toMatchObject({ code: 'already_sent' })
    expect(sender.broadcasts).toHaveLength(1)
  })

  it('pays once between instances that share a store', async () => {
    const one = setup()
    const { store, sender } = one
    const two = setup({ store, sender })
    const results = await settle(
      Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? one : two).relay.send(ticket(1n, BigInt(i >> 2)))
      )
    )
    expect(sender.broadcasts).toHaveLength(1)
    const done = results.find((r) => typeof r === 'object') as { id: `0x${string}` }
    expect(await one.relay.status(done.id)).toEqual(await two.relay.status(done.id))
  })

  it('pays one of the calls that share any of several tickets', async () => {
    const { relay, sender } = setup()
    sender.mines = false
    const first = await relay.send(useTwo(1n, 2n))
    for (const data of [useTwo(2n, 1n), useTwo(3n, 1n), useTwo(2n, 4n)])
      await expect(relay.send(data)).rejects.toMatchObject({ code: 'in_progress' })
    expect(await relay.send(useTwo(1n, 2n))).toEqual(first)
    expect(await relay.send(useTwo(3n, 4n))).toMatchObject({ status: 'pending' })
    expect(sender.broadcasts).toHaveLength(2)
    sender.mine()
    await expect(relay.send(useTwo(3n, 1n))).rejects.toMatchObject({ code: 'already_sent' })
  })

  it('pays one of the calls that arrive together and share any ticket', async () => {
    const { relay, sender } = setup()
    // Their nonces differ, so only the lock keeps them apart.
    const quote = sender.quote.bind(sender)
    sender.quote = async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return quote(...args)
    }
    const calls = [useTwo(1n, 2n), useTwo(1n, 3n), useTwo(4n, 1n), ticket(1n), returnTicket(1n)]
    await settle(calls.map((data) => relay.send(data)))
    expect(sender.broadcasts).toHaveLength(1)
  })

  it('does not take the reverts of other calls for a forgotten one', async () => {
    const { relay, sender, store } = setup()
    sender.success = false
    await relay.send(useTwo(1n, 2n))
    await relay.send(useTwo(1n, 3n))
    const keys = filter(useTwo(1n, 2n)).onceKeys.map((key) => `once:${key}`)
    const before = await Promise.all(keys.map((key) => store.get(key)))
    sender.success = true
    await relay.send(useTwo(1n, 2n))
    // The store goes back to what it held before the last call.
    for (const [i, key] of keys.entries()) await store.set(key, before[i]!, 60)
    await expect(relay.send(useTwo(2n, 1n))).rejects.toMatchObject({ code: 'already_sent' })
  })

  it('does not let a call that would revert hold back one that works', async () => {
    let release = () => {}
    const stuck = new Promise<void>((resolve) => (release = resolve))
    const { relay } = setup({
      simulate: async (data) => {
        if (data === ticket(1n, 666n)) await stuck
      },
    })
    const bad = relay.send(ticket(1n, 666n))
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
    release()
    await expect(bad).rejects.toMatchObject({ code: 'already_sent' })
  })

  it('leaves a lock that another request took over', async () => {
    const { relay, sender, store, clock } = setup()
    const quote = sender.quote.bind(sender)
    const lock = `lock:${filter(ticket(1n)).onceKeys[0]}`
    sender.quote = async (...args) => {
      clock.now += 200_000
      await store.set(lock, 'another', 180)
      return quote(...args)
    }
    await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'unavailable' })
    expect(await store.get(lock)).toBe('another')
  })
})

describe('two functions that spend the same ticket', () => {
  it('pays for the first and refuses the second', async () => {
    for (const [first, second] of [
      [ticket(1n), returnTicket(1n)],
      [returnTicket(1n), ticket(1n)],
      [useTwo(1n, 2n), returnTicket(2n)],
    ] as const) {
      const { relay, sender } = setup()
      sender.mines = false
      expect(await relay.send(first)).toMatchObject({ status: 'pending' })
      await expect(relay.send(second)).rejects.toMatchObject({ code: 'in_progress' })
      sender.mine()
      await expect(relay.send(second)).rejects.toMatchObject({ code: 'already_sent' })
      expect(sender.broadcasts).toHaveLength(1)
      expect(await relay.send(returnTicket(9n))).toMatchObject({ status: 'pending' })
    }
  })

  it('does not let a name use up the ticket with the same number', async () => {
    const { relay } = setup()
    expect(await relay.send(join(5))).toMatchObject({ status: 'done' })
    expect(await relay.send(ticket(5n))).toMatchObject({ status: 'done' })
  })

  it('pays for one when both arrive at once', async () => {
    const { relay, sender } = setup()
    await settle([relay.send(ticket(1n)), relay.send(returnTicket(1n))])
    expect(sender.broadcasts).toHaveLength(1)
  })

  it('refuses the second even if the store forgets the first', async () => {
    const { relay, sender, now } = setup()
    await relay.send(ticket(1n))
    const later = setup({ sender, store: new MemoryStore(now) })
    await expect(later.relay.send(returnTicket(1n))).rejects.toMatchObject({ code: 'already_sent' })
  })
})

describe('after the chain replaces its last blocks', () => {
  it.each([true, false])(
    'believes the chain over the outcome it saw first (success: %s)',
    async (success) => {
      const { relay, sender, clock } = setup()
      sender.success = success
      const first = await relay.send(ticket(1n))
      expect(first.status).toBe(success ? 'done' : 'reverted')
      // The same transaction lands in another block with the other result, and the bundler forgets.
      const landed = (await sender.recover(first.id))!
      sender.recover = async () => ({ ...landed, success: !success })
      sender.remembers = false
      clock.now += EXPIRES_MS + 1
      const now = { ...first, status: success ? 'reverted' : 'done' }
      expect(await relay.status(first.id)).toEqual(now)

      sender.remembers = sender.success = true
      const next = relay.send(ticket(1n, 2n))
      if (success) expect(await next).toMatchObject({ status: 'done' })
      else await expect(next).rejects.toMatchObject({ code: 'already_sent' })
      expect(sender.broadcasts).toHaveLength(success ? 2 : 1)
      expect(await relay.status(first.id)).toEqual(now)
    }
  )

  it('does not keep saying that a recent call is done', async () => {
    const { relay, sender, clock } = setup()
    const first = await relay.send(ticket(1n))
    sender.reorg()
    expect(await relay.status(first.id)).toMatchObject({ status: 'pending' })
    clock.now += EXPIRES_MS + 1
    expect(await relay.send(ticket(1n, 2n))).toMatchObject({ status: 'done' })
  })
})

describe('after a call reverts in its block', () => {
  it('pays again for the same call or a new one, each in the next place of the count', async () => {
    const { relay, sender } = setup()
    sender.success = false
    const failed = await relay.send(ticket(1n, 1n))
    expect(await relay.status(failed.id)).toEqual(failed)
    expect(await relay.send(ticket(1n, 1n))).toMatchObject({ status: 'reverted' })
    sender.success = true
    const done = await relay.send(ticket(1n, 1n))
    expect(done).toMatchObject({ status: 'done' })
    expect(sender.broadcasts.map((b) => b.sequence)).toEqual([0n, 1n, 2n])
    expect(await relay.send(ticket(1n, 1n))).toEqual(done)
    await expect(relay.send(ticket(1n, 2n))).rejects.toMatchObject({ code: 'already_sent' })
  })

  it('stops after three, whatever the calls', async () => {
    const { relay, sender } = setup()
    sender.success = false
    for (const amount of [1n, 1n, 2n]) await relay.send(ticket(1n, amount))
    for (const amount of [1n, 2n, 3n])
      await expect(relay.send(ticket(1n, amount))).rejects.toMatchObject({
        code: 'too_many_reverts',
      })
    expect(sender.broadcasts).toHaveLength(3)
  })

  it('does not pay again on the word of the bundler alone', async () => {
    const { relay, sender } = setup()
    sender.success = false
    const recover = sender.recover.bind(sender)
    sender.recover = async () => undefined
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'reverted' })
    for (const data of [ticket(1n), ticket(1n, 2n), returnTicket(1n)])
      await expect(relay.send(data)).rejects.toMatchObject({ code: 'in_progress' })
    sender.recover = async (id) => ({ ...(await recover(id))!, success: true })
    await expect(relay.send(ticket(1n, 2n))).rejects.toMatchObject({ code: 'already_sent' })
    expect(sender.broadcasts).toHaveLength(1)
    sender.recover = recover
    sender.success = true
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
  })

  it('keeps the proof for when the bundler and the node have forgotten the call', async () => {
    const { relay, sender, clock } = setup()
    sender.success = false
    const failed = await relay.send(ticket(1n))
    clock.now += 30 * 86_400_000
    sender.remembers = false
    for (const forgotten of [
      async () => undefined,
      async () => Promise.reject(new RelayError('unavailable', 'chain')),
    ]) {
      sender.recover = forgotten
      expect(await relay.status(failed.id)).toEqual(failed)
    }
    sender.remembers = sender.success = true
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
  })

  it('still knows a call that worked when everyone else has forgotten it', async () => {
    const { relay, sender, clock } = setup()
    const done = await relay.send(ticket(1n))
    clock.now += 30 * 86_400_000
    sender.remembers = false
    sender.recover = async () => undefined
    expect(await relay.status(done.id)).toEqual(done)
    expect(await relay.send(ticket(1n))).toEqual(done)
    expect(sender.broadcasts).toHaveLength(1)
  })

  it('counts the reverts of each ticket on its own', async () => {
    const { relay, sender } = setup()
    sender.success = false
    for (const other of [2n, 3n, 4n]) await relay.send(useTwo(1n, other))
    sender.success = true
    await expect(relay.send(useTwo(1n, 5n))).rejects.toMatchObject({ code: 'too_many_reverts' })
    expect(await relay.send(useTwo(4n, 9n))).toMatchObject({ status: 'done' })
  })

  it('allows a new call long after the bundler forgot the first', async () => {
    const { relay, sender, clock } = setup()
    sender.success = false
    sender.remembers = false
    await relay.send(ticket(1n, 1n))
    clock.now += EXPIRES_MS + 1
    sender.success = sender.remembers = true
    expect(await relay.send(ticket(1n, 2n))).toMatchObject({ status: 'done' })
  })

  it('lands nothing while its node is behind the bundler', async () => {
    const { relay, sender } = setup()
    sender.success = false
    await relay.send(ticket(1n, 1n))
    sender.sequence = async () => 0n
    await expect(relay.send(ticket(1n, 2n))).rejects.toMatchObject({ code: 'sponsor_refused' })
    expect(sender.landed).toBe(1)
  })
})

describe('a broadcast without a clear answer', () => {
  it('keeps the hash and the money held when the answer is lost', async () => {
    const { relay, sender } = setup()
    sender.failBroadcast = new RelayError('unavailable', 'bundler')
    sender.arrives = false
    sender.maxCost = parseEther('0.6')
    const first = await relay.send(ticket(1n))
    expect(first.status).toBe('pending')
    await expect(relay.send(ticket(2n))).rejects.toMatchObject({ code: 'daily_limit' })
  })

  it('returns the transaction when the call arrived all the same', async () => {
    const { relay, sender } = setup()
    sender.failBroadcast = new RelayError('unavailable', 'bundler')
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
  })

  it('frees the call and the money when the bundler refuses it', async () => {
    const { relay, sender } = setup()
    sender.failBroadcast = new Rejected()
    sender.arrives = false
    sender.maxCost = parseEther('0.6')
    await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'sponsor_refused' })
    const [id] = sender.signedIds
    // A copy may have been given this hash while the first was on its way.
    expect(await relay.status(id!)).toEqual({ status: 'expired', id })
    sender.failBroadcast = undefined
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
  })

  it('puts back the earlier record when a second attempt is refused', async () => {
    const { relay, sender } = setup()
    sender.success = false
    const failed = await relay.send(ticket(1n, 1n))
    sender.failBroadcast = new Rejected()
    sender.arrives = false
    await expect(relay.send(ticket(1n, 2n))).rejects.toMatchObject({ code: 'sponsor_refused' })
    expect(await relay.status(failed.id)).toEqual(failed)
    sender.failBroadcast = undefined
    sender.success = true
    expect(await relay.send(ticket(1n, 2n))).toMatchObject({ status: 'done' })
    expect(sender.broadcasts.map((b) => b.sequence)).toEqual([0n, 1n])
  })

  it('sends nothing when the record cannot be saved', async () => {
    const memory = new MemoryStore(() => Date.UTC(2027, 0, 7, 12))
    const set = memory.set.bind(memory)
    memory.set = async (key, ...rest) => {
      if (key.startsWith('once:')) throw new RelayError('unavailable', 'store')
      return set(key, ...rest)
    }
    const { relay, sender } = setup({ store: memory })
    await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'unavailable' })
    expect(sender.broadcasts).toHaveLength(0)
  })

  it('sends nothing once the lock could be running out', async () => {
    const { relay, sender, clock } = setup()
    const quote = sender.quote.bind(sender)
    sender.quote = async (...args) => {
      clock.now += 91_000
      return quote(...args)
    }
    await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'unavailable' })
    expect(sender.broadcasts).toHaveLength(0)
  })
})

describe('limits', () => {
  it('stops at the calls per minute of one function and leaves the others', async () => {
    const { relay, clock } = setup()
    await relay.send(join(1))
    await relay.send(join(2))
    await expect(relay.send(join(3))).rejects.toMatchObject({ code: 'busy' })
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
    clock.now += 60_000
    expect(await relay.send(join(3))).toMatchObject({ status: 'done' })
  })

  it('stops one function at its share of the day and leaves the rest', async () => {
    const { relay, sender, clock } = setup()
    sender.maxCost = sender.cost = parseEther('0.06')
    await relay.send(join(1))
    await expect(relay.send(join(2))).rejects.toMatchObject({ code: 'daily_limit' })
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
    clock.now += 86_400_000
    expect(await relay.send(join(2))).toMatchObject({ status: 'done' })
  })

  it('never passes the total of the day, even when calls run together', async () => {
    const { relay, sender } = setup()
    sender.mines = false
    sender.maxCost = parseEther('0.09')
    const results = await settle(
      Array.from({ length: 30 }, (_, i) => relay.send(ticket(BigInt(i))))
    )
    expect(sender.broadcasts.length).toBeLessThanOrEqual(11)
    expect(results.filter((r) => r === 'daily_limit').length).toBeGreaterThanOrEqual(19)
  })

  it('counts what a call cost and gives back the rest', async () => {
    const { relay, sender } = setup()
    sender.maxCost = parseEther('0.9')
    sender.cost = parseEther('0.05')
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
    expect(await relay.send(ticket(2n))).toMatchObject({ status: 'done' })
    expect(await relay.send(ticket(3n))).toMatchObject({ status: 'done' })
    await expect(relay.send(ticket(4n))).rejects.toMatchObject({ code: 'daily_limit' })
  })

  it('gives it back for calls that outlast the wait, whoever asks and only once', async () => {
    const { relay, sender } = setup()
    sender.maxCost = parseEther('0.6')
    sender.cost = parseEther('0.1')
    sender.mines = false
    const first = await relay.send(ticket(1n))
    await expect(relay.send(ticket(2n))).rejects.toMatchObject({ code: 'daily_limit' })
    sender.mine()
    await Promise.all(Array.from({ length: 5 }, () => relay.status(first.id)))
    // 0.1 is spent, so one more call fits and a second one doesn't.
    expect((await relay.send(ticket(2n))).status).toBe('pending')
    await expect(relay.send(ticket(3n))).rejects.toMatchObject({ code: 'daily_limit' })
  })

  it('gives it back when the sponsorship is refused or the total is used up', async () => {
    const { relay, sender, store, clock } = setup()
    const day = Math.floor(clock.now / 86_400_000)
    const held = async (name = '') => Number(await store.get(`day:${name}${day}`))
    const quote = sender.quote.bind(sender)
    sender.quote = async (...args) => ({
      ...(await quote(...args)),
      sign: async () => {
        throw new RelayError('sponsor_refused', 'paymaster')
      },
    })
    await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'sponsor_refused' })
    expect([await held(), await held('useTicket:')]).toEqual([0, 0])

    sender.quote = quote
    sender.maxCost = sender.cost = parseEther('0.6')
    await relay.send(ticket(1n))
    // It fits in this function's share and not in the total.
    await expect(relay.send(returnTicket(2n))).rejects.toMatchObject({ code: 'daily_limit' })
    expect(await held('returnTicket:')).toBe(0)
    expect(await held()).toBe(600_000_000)
  })

  it('gives it back when a call expires', async () => {
    const { relay, sender, clock } = setup()
    sender.maxCost = parseEther('0.6')
    sender.mines = false
    const first = await relay.send(ticket(1n))
    clock.now += EXPIRES_MS + 1
    expect(await relay.status(first.id)).toMatchObject({ status: 'expired' })
    expect((await relay.send(ticket(2n))).status).toBe('pending')
  })

  it('gives it back once when saving fails halfway', async () => {
    const { relay, sender, store, clock } = setup()
    sender.maxCost = parseEther('0.6')
    const set = store.set.bind(store)
    let broken = true
    store.set = async (key, ...rest) => {
      if (broken && key.startsWith('once:')) throw new RelayError('unavailable', 'store')
      return set(key, ...rest)
    }
    await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'unavailable' })
    const [day] = [`day:${Math.floor(clock.now / 86_400_000)}`]
    expect(Number(await store.get(day))).toBe(0)
    broken = false
    // Nothing was sent, so nothing is pending.
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
  })

  it('gives it back later when the store failed at first', async () => {
    const { relay, sender, store } = setup()
    sender.maxCost = parseEther('0.6')
    const set = store.set.bind(store)
    let broken = false
    store.set = async (key, ...rest) => {
      if (broken && key.startsWith('settled:')) throw new RelayError('unavailable', 'store')
      return set(key, ...rest)
    }
    broken = true
    const first = await relay.send(ticket(1n))
    expect(first.status).toBe('done')
    broken = false
    await relay.status(first.id)
    expect(await relay.send(ticket(2n))).toMatchObject({ status: 'done' })
  })

  it('caps every request, including those it never pays for', async () => {
    const { relay } = setup({
      requestsPerMinute: 2,
      simulate: async () => {
        throw new RelayError('would_revert')
      },
    })
    const results = await settle([1n, 2n, 3n].map((i) => relay.send(ticket(i))))
    expect(results.filter((r) => r === 'busy')).toHaveLength(1)
    await expect(relay.status(`0x${'11'.repeat(32)}`)).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('requests that the bundler meters', () => {
  it('asks once for the price of a call that needs too much gas', async () => {
    const { relay, sender, clock } = setup()
    sender.gas = 1_000_001n
    for (let i = 0; i < 10; i++)
      await expect(relay.send(ticket(1n))).rejects.toMatchObject({ code: 'too_much_gas' })
    expect(sender.quotes).toBe(1)
    // Other calls for the same ticket still get their chance, and so does this one a bit later.
    sender.gas = 1n
    clock.now += 600_001
    expect(await relay.send(ticket(1n))).toMatchObject({ status: 'done' })
  })

  it('asks for no price once the calls of the minute are used up', async () => {
    const { relay, sender } = setup()
    sender.gas = 1_000_001n
    for (const n of [1, 2])
      await expect(relay.send(join(n))).rejects.toMatchObject({ code: 'too_much_gas' })
    for (const n of [3, 4, 5])
      await expect(relay.send(join(n))).rejects.toMatchObject({ code: 'busy' })
    expect(sender.quotes).toBe(2)
  })

  it('asks for no price once the money of the day is used up', async () => {
    const { relay, sender } = setup()
    sender.maxCost = sender.cost = parseEther('1')
    await relay.send(ticket(1n))
    for (const data of [ticket(2n), returnTicket(3n)])
      await expect(relay.send(data)).rejects.toMatchObject({ code: 'daily_limit' })
    expect(sender.quotes).toBe(1)
  })

  it('stops at the quotes of the day for one function and leaves the others', async () => {
    const { relay, sender, clock } = setup({ filter: cappedFilter(3, 3) })
    sender.gas = 1_000_001n
    const results = await settle([1n, 2n, 3n, 4n, 5n].map((i) => relay.send(ticket(i))))
    expect(results.filter((r) => r === 'daily_limit')).toHaveLength(2)
    expect(sender.quotes).toBe(3)
    sender.gas = 1n
    expect(await relay.send(returnTicket(9n))).toMatchObject({ status: 'done' })
    clock.now += 86_400_000
    expect(await relay.send(ticket(6n))).toMatchObject({ status: 'done' })
  })

  it('stops at the paid calls of the day before it asks for another price', async () => {
    const { relay, sender } = setup({ filter: cappedFilter(9, 2) })
    for (const i of [1n, 2n]) await relay.send(ticket(i))
    await expect(relay.send(ticket(3n))).rejects.toMatchObject({ code: 'daily_limit' })
    expect(sender.quotes).toBe(2)
    expect(sender.signed).toBe(2)
  })

  it('counts a paid call that the bundler refused, and not one that was never sponsored', async () => {
    const { relay, sender } = setup({ filter: cappedFilter(9, 2) })
    sender.maxCost = parseEther('2')
    for (const i of [1n, 2n, 3n])
      await expect(relay.send(ticket(i))).rejects.toMatchObject({ code: 'daily_limit' })
    sender.maxCost = 1n
    sender.arrives = false
    sender.failBroadcast = new Rejected()
    for (const i of [4n, 5n])
      await expect(relay.send(ticket(i))).rejects.toMatchObject({ code: 'sponsor_refused' })
    await expect(relay.send(ticket(6n))).rejects.toMatchObject({ code: 'daily_limit' })
    expect(sender.signed).toBe(2)
  })

  it('says that the day is used up, and keeps saying it', async () => {
    const { relay, sender } = setup({ filter: cappedFilter(1, 1) })
    sender.gas = 1_000_001n
    await expect(relay.send(join(1))).rejects.toMatchObject({ code: 'too_much_gas' })
    for (const n of [2, 3, 4, 5])
      await expect(relay.send(join(n))).rejects.toMatchObject({ code: 'daily_limit' })
    expect(sender.quotes).toBe(1)
  })

  it('answers about old calls without lookups and with a node that dropped its logs', async () => {
    const { relay, sender, clock } = setup({ lookupsPerDay: 0 })
    const done = await relay.send(ticket(1n))
    sender.mines = false
    const lost = await relay.send(ticket(2n))
    sender.recover = async () => Promise.reject(new RelayError('unavailable', 'chain'))
    clock.now += EXPIRES_MS + 1
    expect(await relay.status(lost.id)).toMatchObject({ status: 'expired' })
    clock.now += 2 * 86_400_000
    expect(await relay.status(done.id)).toEqual(done)
    expect(sender.lookups).toBe(0)
  })

  it('looks up calls in the chain once the lookups of the day are used up', async () => {
    const { relay, sender } = setup({ lookupsPerDay: 3 })
    const done = await relay.send(ticket(1n))
    for (let i = 0; i < 10; i++) expect(await relay.status(done.id)).toEqual(done)
    expect(await relay.send(ticket(1n))).toEqual(done)
    expect(await relay.send(ticket(2n))).toMatchObject({ status: 'done' })
    expect(sender.lookups).toBe(3)
  })
})

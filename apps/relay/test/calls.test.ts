// SPDX-License-Identifier: GPL-3.0-or-later
import { type Hex, encodeFunctionData, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import { type FunctionRule, createCallFilter } from '../src/calls'
import { EXAMPLE_ABI, RULES, TARGET, filter, join, returnTicket, ticket, useTwo } from './helpers'

const rule = (name: string, ...once: string[]): FunctionRule => ({
  name,
  once: { thing: once },
  callsPerMinute: 1,
  quotesPerDay: 1_000,
  callsPerDay: 1_000,
  dayWei: 1n,
})

describe('the allow list', () => {
  it('accepts listed functions only', () => {
    expect(filter(ticket(1n)).rule.name).toBe('useTicket')
    expect(filter(join(1)).rule.name).toBe('join')
    const other = encodeFunctionData({ abi: EXAMPLE_ABI, functionName: 'other', args: [1n] })
    for (const data of [other, '0x', '0x12', '0xdeadbeef'] as Hex[])
      expect(() => filter(data)).toThrow('call_not_allowed')
  })

  it('refuses long, short, padded and non-canonical calldata', () => {
    expect(() => filter(ticket(1n, 1n, `0x${'00'.repeat(1_000)}`))).toThrow('too_large')
    expect(() => filter(ticket(1n).slice(0, -64) as Hex)).toThrow('call_not_allowed')
    expect(() => filter(`${ticket(1n)}00`)).toThrow('call_not_allowed')
    // The same address with rubbish in the bytes that the ABI leaves empty.
    const dirty = ticket(1n).replace(/(0x.{8}.{64})0/, '$1f') as Hex
    expect(dirty).not.toBe(ticket(1n))
    expect(() => filter(dirty)).toThrow('call_not_allowed')
  })

  it('gives calls that spend the same ticket the same key', () => {
    const [a, b, c] = [filter(ticket(1n, 1n)), filter(ticket(1n, 2n)), filter(ticket(2n, 1n))]
    expect(a.onceKeys).toEqual(b.onceKeys)
    expect(a.channel).toBe(b.channel)
    expect(a.digest).not.toBe(b.digest)
    expect(a.channel).not.toBe(c.channel)
    expect(filter(ticket(1n).toUpperCase().replace('0X', '0x') as Hex)).toEqual(a)
  })

  it('gives a call one key for each thing it spends, in any order', () => {
    const [ab, ba, aa] = [filter(useTwo(1n, 2n)), filter(useTwo(2n, 1n)), filter(useTwo(1n, 1n))]
    expect(ab.onceKeys).toHaveLength(2)
    expect(ab.onceKeys).toEqual(ba.onceKeys)
    expect(aa.onceKeys).toHaveLength(1)
    expect(ab.onceKeys).toContain(aa.onceKeys[0])
  })

  it('gives two functions that spend the same value the same key, whatever its type', () => {
    expect(filter(returnTicket(7n)).onceKeys).toEqual(filter(ticket(7n)).onceKeys)
    expect(filter(returnTicket(7n)).channel).toBe(filter(ticket(7n)).channel)
    expect(filter(returnTicket(8n)).channel).not.toBe(filter(ticket(7n)).channel)
  })

  it('keeps kinds apart, so a name can not use up a ticket', () => {
    expect(filter(join(7)).onceKeys).not.toEqual(filter(ticket(7n)).onceKeys)
  })

  it('starts a clean count for another target', () => {
    const elsewhere = createCallFilter(`0x${'dd'.repeat(20)}`, EXAMPLE_ABI, RULES, 1_000)
    expect(elsewhere(join(1)).channel).not.toBe(filter(join(1)).channel)
  })
})

describe('the argument that is used once', () => {
  const abi = parseAbi([
    'struct Inner { uint256[2] pair; address who; }',
    'function deep(Inner inner, uint256[] list, (uint256, bytes32) unnamed, bytes blob, bool flag)',
    'function twice(uint256 a)',
    'function twice(uint256 a, uint256 b)',
  ])
  const data = (list: bigint[]) =>
    encodeFunctionData({
      abi,
      functionName: 'deep',
      args: [{ pair: [5n, 6n], who: TARGET }, list, [7n, `0x${'ab'.repeat(32)}`], '0x', true],
    })
  const keyAt = (path: string, list: bigint[] = [5n, 9n]) =>
    createCallFilter(TARGET, abi, [rule('deep', path)], 1_000)(data(list)).channel

  it('is found inside tuples and arrays', () => {
    expect(keyAt('inner.pair.0')).toBe(keyAt('list.0'))
    expect(keyAt('inner.pair.0')).toBe(keyAt('0.0.0'))
    expect(keyAt('unnamed.0')).toBe(keyAt('list.0', [7n]))
    expect(keyAt('inner.who')).not.toBe(keyAt('unnamed.1'))
    expect(keyAt('list.1')).not.toBe(keyAt('list.0'))
  })

  it('must be there in the call', () => {
    expect(() => keyAt('list.2')).toThrow('call_not_allowed')
  })

  it.each(['', 'nope', '9', 'inner', 'inner.nope', 'inner.pair', 'inner.pair.2', 'list', 'list.x'])(
    'fails at start for the path "%s"',
    (path) => expect(() => keyAt(path)).toThrow()
  )
  it.each(['blob', 'flag', 'flag.0'])('fails at start for "%s", which is not a single value', (p) =>
    expect(() => keyAt(p)).toThrow()
  )

  it('fails at start for a function that is missing or overloaded', () => {
    for (const name of ['nope', 'twice'])
      expect(() => createCallFilter(TARGET, abi, [rule(name, '0')], 1)).toThrow('exactly once')
  })
})

// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest'
import { ClientLimits, clientNetwork } from '../src/clients'

const from = (value?: string) => new Headers(value === undefined ? {} : { 'x-real-ip': value })
const limitsFor = (requestsPerMinute = 2, now = () => 0) =>
  new ClientLimits({ header: 'x-real-ip', requestsPerMinute }, now)

describe('the limit by client', () => {
  it('stops one client and leaves the others, for calls and for lookups apart', () => {
    const limits = limitsFor()
    for (let i = 0; i < 2; i++) limits.check(from('192.0.2.1'), 'send')
    expect(() => limits.check(from('192.0.2.1'), 'send')).toThrow('busy')
    limits.check(from('192.0.2.1'), 'status')
    limits.check(from('192.0.2.2'), 'send')
  })

  it('starts again every minute', () => {
    let now = 0
    const limits = limitsFor(1, () => now)
    limits.check(from('192.0.2.1'), 'send')
    expect(() => limits.check(from('192.0.2.1'), 'send')).toThrow('busy')
    now = 60_000
    limits.check(from('192.0.2.1'), 'send')
  })

  it('counts every request without one valid address together', () => {
    const limits = limitsFor()
    limits.check(from(), 'send')
    limits.check(from('192.0.2.1, 192.0.2.2'), 'send')
    for (const value of ['nonsense', '', 'fe80::1%eth0', '192.0.2.300'])
      expect(() => limits.check(from(value), 'send')).toThrow('busy')
  })

  it('counts the clients past its memory together', () => {
    const limits = limitsFor()
    const nth = (i: number) => from(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`)
    for (let i = 0; i < 10_002; i++) limits.check(nth(i), 'send')
    expect(() => limits.check(nth(10_002), 'send')).toThrow('busy')
    limits.check(nth(0), 'send')
  })

  it('drops the counts after a minute without any request', () => {
    vi.useFakeTimers()
    const clear = vi.spyOn(Map.prototype, 'clear')
    try {
      limitsFor(2, () => 60_000).check(from('192.0.2.1'), 'send')
      vi.advanceTimersByTime(59_999)
      expect(clear).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(clear).toHaveBeenCalledOnce()
    } finally {
      clear.mockRestore()
      vi.useRealTimers()
    }
  })

  it('shows no address, not even to whoever looks inside', () => {
    const limits = limitsFor()
    limits.check(from('192.0.2.77'), 'send')
    expect(JSON.stringify([limits, ...Object.values(limits)])).not.toContain('192.0.2')
    expect(Object.keys(limits).sort()).toEqual(['limit', 'now'])
  })
})

it.each([
  ['192.0.2.1', '192.0.2.1'],
  [' 192.0.2.1 ', '192.0.2.1'],
  ['::ffff:192.0.2.1', '192.0.2.1'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
  ['2001:DB8:1:2::9', '2001:db8:1:2'],
  ['2001:0db8:0001:0002:0:0:0:9', '2001:db8:1:2'],
  ['2001:db8::', '2001:db8:0:0'],
  ['::1', '0:0:0:0'],
  ['::', '0:0:0:0'],
  ['host.example', undefined],
  [null, undefined],
])('reads %s as the network %s', (value, network) => {
  expect(clientNetwork(value)).toBe(network)
})

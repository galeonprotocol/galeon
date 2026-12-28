// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import {
  formatAddress,
  formatAmount,
  parseAddress,
  parseAmount,
  testAddress,
} from '../src/app/format.js'

describe('amounts', () => {
  it('reads a comma or a point as decimals', () => {
    expect(parseAmount('25')).toBe(25_000_000n)
    expect(parseAmount(' 25,5 ')).toBe(25_500_000n)
    expect(parseAmount('0.05')).toBe(50_000n)
  })

  it('refuses what could mean something else', () => {
    for (const text of ['', '1.000', '1,234', '-5', '5e3', '1,2,3', ',5', '5,', 'cinco']) {
      expect(parseAmount(text)).toBeUndefined()
    }
  })

  it('shows every decimal that matters', () => {
    expect(formatAmount(75_000_000n)).toBe('75')
    expect(formatAmount(12_500_000n)).toBe('12,50')
    expect(formatAmount(1n)).toBe('0,000001')
    expect(formatAmount(0n)).toBe('0')
  })
})

describe('addresses', () => {
  it('reads forty hexadecimal digits and writes them back', () => {
    const text = '0x00000000000000000000000000000000000a11ce'
    expect(parseAddress(` ${text.toUpperCase().replace('0X', '0x')} `)).toBe(0xa11cen)
    expect(formatAddress(0xa11cen)).toBe(text)
  })

  it('refuses anything else, and the zero address', () => {
    for (const text of ['', '0x12', 'a11ce'.padStart(40, '0'), '0x' + '0'.repeat(40)]) {
      expect(parseAddress(text)).toBeUndefined()
    }
  })

  it('makes a different test address each time', () => {
    expect(parseAddress(formatAddress(testAddress()))).toBeDefined()
    expect(testAddress()).not.toBe(testAddress())
  })
})

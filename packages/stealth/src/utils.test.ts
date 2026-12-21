import { describe, expect, it } from 'vitest'
import { bytesToHex, hexToBytes, scalarToBytes, validateBytes } from './utils'

describe('hexToBytes', () => {
  it('checks the expected length', () => {
    expect(hexToBytes('0xabcd', 2)).toEqual(new Uint8Array([0xab, 0xcd]))
    expect(() => hexToBytes('abcd', 3)).toThrow('Expected 3 bytes')
  })

  it.each(['', '0x'])('rejects an empty string %j', (input) => {
    expect(() => hexToBytes(input)).toThrow('empty')
  })

  it('rejects a non-string', () => {
    expect(() => hexToBytes(42 as unknown as string)).toThrow('must be a string')
  })
})

describe('bytesToHex', () => {
  it('rejects a non-Uint8Array', () => {
    expect(() => bytesToHex([1, 2] as unknown as Uint8Array)).toThrow('must be a Uint8Array')
  })
})

describe('scalarToBytes', () => {
  it('pads to 32 bytes', () => {
    expect(bytesToHex(scalarToBytes(1n))).toBe(`${'00'.repeat(31)}01`)
  })

  it('rejects a negative scalar or a non-bigint', () => {
    expect(() => scalarToBytes(-1n)).toThrow('non-negative')
    expect(() => scalarToBytes(1 as unknown as bigint)).toThrow('must be a bigint')
  })

  it('rejects a scalar wider than 32 bytes', () => {
    expect(() => scalarToBytes((1n << 256n) | (1n << 260n))).toThrow('Expected 32 bytes')
  })
})

describe('validateBytes', () => {
  it('names the input in its errors', () => {
    expect(() => validateBytes(new Uint8Array(2), 3, 'Key')).toThrow('Key must be 3 bytes, got 2')
    expect(() => validateBytes('ab' as unknown as Uint8Array, 2, 'Key')).toThrow(
      'Key must be a Uint8Array'
    )
  })
})

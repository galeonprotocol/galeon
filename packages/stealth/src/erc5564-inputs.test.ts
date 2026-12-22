/**
 * Input validation of the ERC-5564 functions: keys out of range, points off
 * the curve and malformed meta-addresses must throw, never produce output.
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { describe, expect, it } from 'vitest'
import {
  SCHEME_ID,
  computeErc5564ViewTag,
  deriveErc5564StealthPrivateKey,
  generateErc5564StealthAddress,
  generateErc5564StealthAddressDeterministic,
} from './erc5564'
import { formatStealthMetaAddress, parseStealthMetaAddress } from './meta-address'
import { deriveStealthKeysFromMnemonic } from './seed-keys'
import { bytesToHex, hexToBytes } from './utils'
import type { StealthMetaAddress } from './types'

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const ORDER = secp256k1.Point.Fn.ORDER
const keys = deriveStealthKeysFromMnemonic(MNEMONIC)
const metaAddress = formatStealthMetaAddress(keys.spendingPublicKey, keys.viewingPublicKey, 8453)
const ephemeral = secp256k1.getPublicKey(hexToBytes('11'.repeat(32)), true)

/** 33 bytes with a valid prefix whose x has no point on the curve. */
const OFF_CURVE = (() => {
  for (let x = 1n; ; x++) {
    const bytes = hexToBytes(`02${x.toString(16).padStart(64, '0')}`)
    try {
      secp256k1.Point.fromBytes(bytes)
    } catch {
      return bytes
    }
  }
})()

const BAD_SCALARS = [
  ['zero', new Uint8Array(32), 'cannot be zero'],
  ['the curve order', hexToBytes(ORDER.toString(16)), 'less than curve order'],
  ['2^256 - 1', new Uint8Array(32).fill(0xff), 'less than curve order'],
  ['33 bytes', new Uint8Array(33).fill(1), 'must be 32 bytes'],
] as const

describe('SCHEME_ID', () => {
  it('is ERC-5564 scheme 1', () => {
    expect(SCHEME_ID).toBe(1)
  })
})

describe('private key range', () => {
  it.each(BAD_SCALARS)('rejects an ephemeral key that is %s', (_, key, message) => {
    expect(() => generateErc5564StealthAddressDeterministic(metaAddress, key, 8453)).toThrow(
      message
    )
  })

  it.each(BAD_SCALARS)('rejects a viewing key that is %s', (_, key, message) => {
    expect(() => computeErc5564ViewTag(ephemeral, key)).toThrow(message)
    expect(() => deriveErc5564StealthPrivateKey(ephemeral, keys.spendingPrivateKey, key)).toThrow(
      message
    )
  })

  it.each(BAD_SCALARS)('rejects a spending key that is %s', (_, key, message) => {
    expect(() => deriveErc5564StealthPrivateKey(ephemeral, key, keys.viewingPrivateKey)).toThrow(
      message
    )
  })

  it('accepts the largest valid key, n - 1', () => {
    const max = hexToBytes((ORDER - 1n).toString(16))
    const sent = generateErc5564StealthAddressDeterministic(metaAddress, max, 8453)
    expect(sent.ephemeralPublicKey).toEqual(secp256k1.getPublicKey(max, true))
  })
})

describe('ephemeral public key', () => {
  it('rejects a key that is not on the curve', () => {
    expect(() => computeErc5564ViewTag(OFF_CURVE, keys.viewingPrivateKey)).toThrow()
    expect(() =>
      deriveErc5564StealthPrivateKey(OFF_CURVE, keys.spendingPrivateKey, keys.viewingPrivateKey)
    ).toThrow()
  })

  it.each([32, 34, 65])('rejects a %i-byte key', (length) => {
    const key = new Uint8Array(length).fill(2)
    expect(() => computeErc5564ViewTag(key, keys.viewingPrivateKey)).toThrow('must be 33 bytes')
  })

  it('rejects an uncompressed key', () => {
    const uncompressed = secp256k1.getPublicKey(hexToBytes('11'.repeat(32)), false)
    expect(() => computeErc5564ViewTag(uncompressed, keys.viewingPrivateKey)).toThrow(
      'must be 33 bytes'
    )
  })
})

describe('stealth meta-address', () => {
  const hexPart = metaAddress.slice('st:base:0x'.length)

  it('round-trips through parse and format', () => {
    const parsed = parseStealthMetaAddress(metaAddress, 8453)
    expect(parsed.spendingPublicKey).toEqual(keys.spendingPublicKey)
    expect(parsed.viewingPublicKey).toEqual(keys.viewingPublicKey)
    expect(formatStealthMetaAddress(parsed.spendingPublicKey, parsed.viewingPublicKey, 8453)).toBe(
      metaAddress
    )
  })

  it.each([
    ['an Ethereum address', `st:eth:0x${hexPart}`, 'must start with "st:base:0x"'],
    ['a prototype address', `st:mnt:0x${hexPart}`, 'must start with "st:base:0x"'],
    ['no 0x', `st:base:${hexPart}`, 'must start with "st:base:0x"'],
    ['a repeated 0x', `st:base:0x0x${hexPart}`, 'repeated 0x prefix'],
    ['an odd number of hex digits', `st:base:0x${hexPart.slice(1)}`, 'odd length'],
    ['65 bytes', `st:base:0x${hexPart.slice(2)}`, 'expected 66 bytes, got 65'],
    ['bad hex', `st:base:0x${'zz'.repeat(66)}`, 'invalid characters'],
    ['an empty key part', 'st:base:0x', 'empty'],
  ])('rejects %s', (_, address, message) => {
    expect(() => parseStealthMetaAddress(address as StealthMetaAddress, 8453)).toThrow(message)
  })

  it('rejects a spending or viewing key off the curve', () => {
    const off = bytesToHex(OFF_CURVE)
    const view = bytesToHex(keys.viewingPublicKey)
    const spend = bytesToHex(keys.spendingPublicKey)
    expect(() => parseStealthMetaAddress(`st:base:0x${off}${view}`, 8453)).toThrow(
      'Spending public key is not a valid secp256k1 point'
    )
    expect(() => parseStealthMetaAddress(`st:base:0x${spend}${off}`, 8453)).toThrow(
      'Viewing public key is not a valid secp256k1 point'
    )
    expect(() => generateErc5564StealthAddress(`st:base:0x${spend}${off}`, 8453)).toThrow(
      'not a valid secp256k1 point'
    )
  })

  it('refuses to format keys that are not compressed points', () => {
    expect(() => formatStealthMetaAddress(new Uint8Array(32), keys.viewingPublicKey, 8453)).toThrow(
      'must be 33 bytes'
    )
    expect(() => formatStealthMetaAddress(keys.spendingPublicKey, OFF_CURVE, 8453)).toThrow(
      'not a valid secp256k1 point'
    )
  })
})

describe('generateErc5564StealthAddress', () => {
  it('uses a fresh ephemeral key for each payment', () => {
    const a = generateErc5564StealthAddress(metaAddress, 8453)
    const b = generateErc5564StealthAddress(metaAddress, 8453)
    expect(a.ephemeralPublicKey).not.toEqual(b.ephemeralPublicKey)
    expect(a.stealthAddress).not.toBe(b.stealthAddress)
    expect(a.stealthAddress).toMatch(/^0x[0-9a-f]{40}$/)
  })
})

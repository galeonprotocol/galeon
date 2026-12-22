/**
 * Property-based tests: invariants of the ERC-5564 functions over random
 * seeds and ephemeral keys.
 */

import { secp256k1 } from '@noble/curves/secp256k1.js'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  computeErc5564ViewTag,
  deriveErc5564StealthPrivateKey,
  generateErc5564StealthAddressDeterministic,
} from './erc5564'
import { formatStealthMetaAddress, parseStealthMetaAddress } from './meta-address'
import { scanErc5564Announcements } from './scan'
import { deriveStealthKeysFromSeed } from './seed-keys'
import { bytesToHex, hexToBytes, scalarToBytes } from './utils'
import type { Announcement, StealthAddressResult, StealthKeys } from './types'

const ORDER = secp256k1.Point.Fn.ORDER

const seedArb = fc.uint8Array({ minLength: 64, maxLength: 64 })
const keysArb = seedArb.map((seed) => deriveStealthKeysFromSeed(seed))
const ephemeralArb = fc.bigInt({ min: 1n, max: ORDER - 1n }).map(scalarToBytes)

const metaAddressOf = (keys: StealthKeys) =>
  formatStealthMetaAddress(keys.spendingPublicKey, keys.viewingPublicKey, 8453)

function announce(sent: StealthAddressResult): Announcement {
  return {
    stealthAddress: sent.stealthAddress,
    ephemeralPubKey: sent.ephemeralPublicKey,
    metadata: new Uint8Array([sent.viewTag]),
    txHash: `0x${'00'.repeat(32)}`,
    blockNumber: 1n,
  }
}

function scan(keys: StealthKeys, announcements: Announcement[]) {
  return scanErc5564Announcements(announcements, keys.spendingPublicKey, keys.viewingPrivateKey)
}

describe('ERC-5564 properties', () => {
  it('the recipient derives the key of the address the sender made', () => {
    fc.assert(
      fc.property(keysArb, ephemeralArb, (keys, eph) => {
        const sent = generateErc5564StealthAddressDeterministic(metaAddressOf(keys), eph, 8453)
        const received = deriveErc5564StealthPrivateKey(
          sent.ephemeralPublicKey,
          keys.spendingPrivateKey,
          keys.viewingPrivateKey
        )
        // The address is computed from the derived private key, so it controls the address
        expect(received.stealthAddress).toBe(sent.stealthAddress)
        expect(computeErc5564ViewTag(sent.ephemeralPublicKey, keys.viewingPrivateKey)).toBe(
          sent.viewTag
        )
      }),
      { numRuns: 100 }
    )
  })

  it('a scan finds every payment to the keys and none to other keys', () => {
    fc.assert(
      fc.property(keysArb, keysArb, ephemeralArb, (mine, theirs, eph) => {
        fc.pre(bytesToHex(mine.spendingPrivateKey) !== bytesToHex(theirs.spendingPrivateKey))
        const toMe = announce(
          generateErc5564StealthAddressDeterministic(metaAddressOf(mine), eph, 8453)
        )
        const toThem = announce(
          generateErc5564StealthAddressDeterministic(metaAddressOf(theirs), eph, 8453)
        )
        expect(scan(mine, [toMe, toThem]).map((p) => p.stealthAddress)).toEqual([
          toMe.stealthAddress,
        ])
        expect(scan(theirs, [toMe, toThem]).map((p) => p.stealthAddress)).toEqual([
          toThem.stealthAddress,
        ])
      }),
      { numRuns: 50 }
    )
  })

  it('distinct ephemeral keys give distinct stealth addresses', () => {
    fc.assert(
      fc.property(keysArb, ephemeralArb, ephemeralArb, (keys, a, b) => {
        fc.pre(bytesToHex(a) !== bytesToHex(b))
        const first = generateErc5564StealthAddressDeterministic(metaAddressOf(keys), a, 8453)
        const second = generateErc5564StealthAddressDeterministic(metaAddressOf(keys), b, 8453)
        expect(first.stealthAddress).not.toBe(second.stealthAddress)
      }),
      { numRuns: 50 }
    )
  })

  it('meta-addresses round-trip through parse and format', () => {
    fc.assert(
      fc.property(keysArb, (keys) => {
        const parsed = parseStealthMetaAddress(metaAddressOf(keys), 8453)
        expect(
          formatStealthMetaAddress(parsed.spendingPublicKey, parsed.viewingPublicKey, 8453)
        ).toBe(metaAddressOf(keys))
      }),
      { numRuns: 50 }
    )
  })

  it('view tags cover most of the 256 values', () => {
    const keys = deriveStealthKeysFromSeed(new Uint8Array(64).fill(7))
    const tags = new Set<number>()
    for (let i = 1n; i <= 500n; i++) {
      tags.add(
        generateErc5564StealthAddressDeterministic(metaAddressOf(keys), scalarToBytes(i), 8453)
          .viewTag
      )
    }
    // 500 uniform draws over 256 values leave about 223 distinct; 180 is far below
    expect(tags.size).toBeGreaterThan(180)
  })
})

describe('hex helpers', () => {
  it('round-trip any bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 100 }), (bytes) => {
        expect(hexToBytes(bytesToHex(bytes))).toEqual(bytes)
        expect(hexToBytes(`0x${bytesToHex(bytes)}`)).toEqual(bytes)
      }),
      { numRuns: 50 }
    )
  })

  it('reject odd-length strings', () => {
    fc.assert(
      fc.property(
        fc
          .string({ unit: fc.constantFrom(...'0123456789abcdef'), minLength: 1, maxLength: 99 })
          .filter((s) => s.length % 2 === 1),
        (oddHex) => {
          expect(() => hexToBytes(oddHex)).toThrow('odd length')
        }
      ),
      { numRuns: 20 }
    )
  })

  it('reject non-hex characters', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 5 }).filter((s) => /[^0-9a-fA-F]/.test(s)),
        (bad) => {
          // Pad to an even length after a valid digit so only the characters are wrong
          const input = `a${bad}`.length % 2 === 0 ? `a${bad}` : `ab${bad}`
          fc.pre(!input.startsWith('0x'))
          expect(() => hexToBytes(input)).toThrow('invalid characters')
        }
      ),
      { numRuns: 20 }
    )
  })
})

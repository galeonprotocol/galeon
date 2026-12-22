/**
 * ERC-5564 scheme 1 interoperability: our functions against vectors from the
 * ScopeLift reference SDK (scripts/vectors/generate.mjs).
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  computeErc5564ViewTag,
  deriveErc5564StealthPrivateKey,
  generateErc5564StealthAddressDeterministic,
} from './erc5564'
import { parseStealthMetaAddress } from './meta-address'
import { checkErc5564Announcement } from './scan'
import { bytesToHex, hexToBytes } from './utils'
import type { Announcement, StealthMetaAddress } from './types'

interface ReferenceVector {
  spendingPrivateKey: `0x${string}`
  viewingPrivateKey: `0x${string}`
  ephemeralPrivateKey: `0x${string}`
  stealthMetaAddress: StealthMetaAddress
  ephemeralPublicKey: `0x${string}`
  viewTag: number
  stealthAddress: `0x${string}`
  stealthPrivateKey: `0x${string}`
}

const file = new URL('../test-vectors/erc5564-scheme1.json', import.meta.url)
const fixture = JSON.parse(readFileSync(file, 'utf8')) as {
  schemeId: number
  columns: (keyof ReferenceVector)[]
  rows: (string | number)[][]
}
const { schemeId } = fixture
const vectors = fixture.rows.map((row) => {
  const v = Object.fromEntries(
    fixture.columns.map((column, i) => [column, row[i]])
  ) as unknown as ReferenceVector
  // The vectors name Ethereum. The prefix isn't hashed, so only the name changes.
  const stealthMetaAddress = v.stealthMetaAddress.replace(/^st:eth:/, 'st:base:')
  return { ...v, stealthMetaAddress: stealthMetaAddress as StealthMetaAddress }
})

const hex = (bytes: Uint8Array): string => `0x${bytesToHex(bytes)}`

function announcementFor(v: ReferenceVector, viewTag: number): Announcement {
  return {
    stealthAddress: v.stealthAddress,
    ephemeralPubKey: hexToBytes(v.ephemeralPublicKey),
    metadata: new Uint8Array([viewTag]),
    txHash: `0x${'00'.repeat(32)}`,
    blockNumber: 1n,
  }
}

describe('ERC-5564 scheme 1 reference vectors', () => {
  it('has at least 200 scheme 1 vectors', () => {
    expect(schemeId).toBe(1)
    expect(vectors.length).toBeGreaterThanOrEqual(200)
  })

  it.each(vectors.map((v, i) => [i, v] as const))('vector %i matches the reference SDK', (_, v) => {
    const spend = hexToBytes(v.spendingPrivateKey)
    const view = hexToBytes(v.viewingPrivateKey)

    const sent = generateErc5564StealthAddressDeterministic(
      v.stealthMetaAddress,
      hexToBytes(v.ephemeralPrivateKey),
      8453
    )
    expect(sent.stealthAddress).toBe(v.stealthAddress.toLowerCase())
    expect(hex(sent.ephemeralPublicKey)).toBe(v.ephemeralPublicKey)
    expect(sent.viewTag).toBe(v.viewTag)

    const ephemeral = hexToBytes(v.ephemeralPublicKey)
    expect(computeErc5564ViewTag(ephemeral, view)).toBe(v.viewTag)

    const received = deriveErc5564StealthPrivateKey(ephemeral, spend, view)
    expect(hex(received.stealthPrivateKey)).toBe(v.stealthPrivateKey)
    expect(received.stealthAddress).toBe(v.stealthAddress.toLowerCase())

    // The scan sees only the spending public key, taken from the vector's meta-address
    const { spendingPublicKey } = parseStealthMetaAddress(v.stealthMetaAddress, 8453)
    const found = checkErc5564Announcement(announcementFor(v, v.viewTag), spendingPublicKey, view)
    expect(found?.stealthAddress).toBe(v.stealthAddress.toLowerCase())
  })

  it('finds no vector payment when the announced view tag is wrong', () => {
    for (const v of vectors) {
      const { spendingPublicKey } = parseStealthMetaAddress(v.stealthMetaAddress, 8453)
      const view = hexToBytes(v.viewingPrivateKey)
      const wrongTag = (v.viewTag + 1) % 256
      expect(
        checkErc5564Announcement(announcementFor(v, wrongTag), spendingPublicKey, view)
      ).toBeNull()
    }
  })
})

/**
 * ERC-5564 scheme 1 interoperability: our functions against vectors from the
 * ScopeLift reference SDK (scripts/generate-erc5564-vectors.mjs), and the
 * legacy x-only functions against outputs pinned before the split.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  computeErc5564ViewTag,
  deriveErc5564StealthPrivateKey,
  generateErc5564StealthAddressDeterministic,
} from './erc5564'
import {
  computeLegacyViewTag,
  deriveLegacyStealthPrivateKey,
  generateLegacyStealthAddressDeterministic,
  generateStealthAddressDeterministic,
} from './address'
import { checkErc5564Announcement, checkLegacyAnnouncement } from './scan'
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
const vectors = fixture.rows.map(
  (row) =>
    Object.fromEntries(
      fixture.columns.map((column, i) => [column, row[i]])
    ) as unknown as ReferenceVector
)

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
      hexToBytes(v.ephemeralPrivateKey)
    )
    expect(sent.stealthAddress).toBe(v.stealthAddress.toLowerCase())
    expect(hex(sent.ephemeralPublicKey)).toBe(v.ephemeralPublicKey)
    expect(sent.viewTag).toBe(v.viewTag)

    const ephemeral = hexToBytes(v.ephemeralPublicKey)
    expect(computeErc5564ViewTag(ephemeral, view)).toBe(v.viewTag)

    const received = deriveErc5564StealthPrivateKey(ephemeral, spend, view)
    expect(hex(received.stealthPrivateKey)).toBe(v.stealthPrivateKey)
    expect(received.stealthAddress).toBe(v.stealthAddress.toLowerCase())

    const found = checkErc5564Announcement(announcementFor(v, v.viewTag), spend, view)
    expect(found?.stealthAddress).toBe(v.stealthAddress.toLowerCase())
  })

  it('the legacy x-only path does not match the reference', () => {
    for (const v of vectors) {
      const legacy = generateLegacyStealthAddressDeterministic(
        v.stealthMetaAddress,
        hexToBytes(v.ephemeralPrivateKey)
      )
      expect(legacy.stealthAddress).not.toBe(v.stealthAddress.toLowerCase())
      const spend = hexToBytes(v.spendingPrivateKey)
      const view = hexToBytes(v.viewingPrivateKey)
      expect(checkLegacyAnnouncement(announcementFor(v, v.viewTag), spend, view)).toBeNull()
    }
  })
})

/** Outputs of the x-only functions before they were split out (same inputs as vectors 0-4). */
const LEGACY_PINNED = [
  [
    '0x535677a3ae5f5f3e8a49e82e07d1b78eac4465c4',
    159,
    '0x35daed70adff47732ef7877711c0542df69a62bd930879ec242b29d40a115d46',
  ],
  [
    '0xdcccf7cee70568174598b4b578e3a4181f870286',
    62,
    '0xb622c7e8d2a0d21d314f6429ea86feb5498a0e22ea44b9a9d8efe3888a9cd68f',
  ],
  [
    '0x5d70952b44d9d10221590084d087e764d214817a',
    198,
    '0x684cc4c63a69ab888a5b8a3f2a0ce3bc4caf2f586b1e615ff72ec5ff2948d5c3',
  ],
  [
    '0x4691761db22918d16ef6114096e22fb4a8121b51',
    237,
    '0x16a34d361b8cbc5877df6b169848cb8ebe51e4b8a509266de644e00b13b157d8',
  ],
  [
    '0x88ee4696bfec7e08a80c6d9c6669f0103f5f741d',
    234,
    '0x83d457ac334c33b0c1f7e6c4dabdb9be6bc60a49f5a4fef6f9976958237a4d73',
  ],
] as const

describe('legacy x-only path', () => {
  it.each(LEGACY_PINNED.map((p, i) => [i, p] as const))(
    'vector %i keeps its prototype output',
    (i, [address, viewTag, stealthPrivateKey]) => {
      const v = vectors[i]
      const meta = v.stealthMetaAddress.replace('st:eth:', 'st:mnt:') as StealthMetaAddress
      const spend = hexToBytes(v.spendingPrivateKey)
      const view = hexToBytes(v.viewingPrivateKey)

      const sent = generateLegacyStealthAddressDeterministic(
        meta,
        hexToBytes(v.ephemeralPrivateKey)
      )
      expect(sent.stealthAddress).toBe(address)
      expect(sent.viewTag).toBe(viewTag)
      expect(computeLegacyViewTag(sent.ephemeralPublicKey, view)).toBe(viewTag)

      const received = deriveLegacyStealthPrivateKey(sent.ephemeralPublicKey, spend, view)
      expect(hex(received.stealthPrivateKey)).toBe(stealthPrivateKey)
      expect(received.stealthAddress).toBe(address)
    }
  )

  it('keeps the unprefixed names as aliases of the legacy functions', () => {
    expect(generateStealthAddressDeterministic).toBe(generateLegacyStealthAddressDeterministic)
  })
})

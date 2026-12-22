import { describe, expect, it } from 'vitest'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import {
  computeErc5564ViewTag,
  deriveErc5564StealthPrivateKey,
  generateErc5564StealthAddressDeterministic,
} from './erc5564'
import { checkErc5564Announcement, scanErc5564Announcements } from './scan'
import { formatStealthMetaAddress } from './meta-address'
import { deriveStealthKeysFromMnemonic } from './seed-keys'
import { hexToBytes } from './utils'
import type { Announcement, StealthKeys } from './types'

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const ORDER = secp256k1.Point.Fn.ORDER

const alice = deriveStealthKeysFromMnemonic(MNEMONIC)
const bob = deriveStealthKeysFromMnemonic(MNEMONIC, '', { account: 1 })

function ephemeralKey(i: number): Uint8Array {
  return hexToBytes((BigInt(i) + 1n).toString(16).padStart(64, '0'))
}

function paymentTo(keys: StealthKeys, i: number, extra: Uint8Array = new Uint8Array()) {
  const sent = generateErc5564StealthAddressDeterministic(
    formatStealthMetaAddress(keys.spendingPublicKey, keys.viewingPublicKey, 8453),
    ephemeralKey(i),
    8453
  )
  const announcement: Announcement = {
    stealthAddress: sent.stealthAddress,
    ephemeralPubKey: sent.ephemeralPublicKey,
    metadata: new Uint8Array([sent.viewTag, ...extra]),
    txHash: `0x${i.toString(16).padStart(64, '0')}`,
    blockNumber: BigInt(100 + i),
  }
  return { sent, announcement }
}

function scanAs(keys: StealthKeys, announcements: Announcement[]) {
  return scanErc5564Announcements(announcements, keys.spendingPublicKey, keys.viewingPrivateKey)
}

describe('scanErc5564Announcements', () => {
  it('finds only the payments to these keys, in order, with their event data', () => {
    const mine = [paymentTo(alice, 1), paymentTo(alice, 3)]
    const theirs = [paymentTo(bob, 2), paymentTo(bob, 4)]
    const all = [theirs[0], mine[0], theirs[1], mine[1]].map((p) => p.announcement)

    const found = scanAs(alice, all)
    expect(found.map((p) => p.txHash)).toEqual(mine.map((p) => p.announcement.txHash))
    expect(found.map((p) => p.blockNumber)).toEqual([101n, 103n])
    expect(found[0].stealthAddress).toBe(mine[0].sent.stealthAddress)

    expect(scanAs(bob, all).map((p) => p.txHash)).toEqual(theirs.map((p) => p.announcement.txHash))
  })

  it('returns no private key, and what it returns is enough to derive one', () => {
    const { announcement, sent } = paymentTo(alice, 13)
    const [payment] = scanAs(alice, [announcement])
    expect(Object.keys(payment).sort()).toEqual([
      'blockNumber',
      'ephemeralPubKey',
      'metadata',
      'stealthAddress',
      'txHash',
    ])
    const spend = deriveErc5564StealthPrivateKey(
      payment.ephemeralPubKey,
      alice.spendingPrivateKey,
      alice.viewingPrivateKey
    )
    expect(spend.stealthAddress).toBe(sent.stealthAddress)
  })

  it('returns the metadata unparsed', () => {
    const { announcement } = paymentTo(alice, 5, new Uint8Array([0xaa, 0xbb]))
    const [payment] = scanAs(alice, [announcement])
    expect(payment.metadata).toEqual(announcement.metadata)
  })

  it('matches a checksummed (mixed-case) stealth address', () => {
    const { announcement } = paymentTo(alice, 6)
    const upper = `0x${announcement.stealthAddress.slice(2).toUpperCase()}` as const
    expect(scanAs(alice, [{ ...announcement, stealthAddress: upper }])).toHaveLength(1)
  })

  it('returns an empty list for no announcements', () => {
    expect(scanAs(alice, [])).toEqual([])
  })

  it('skips a payment whose view tag does not match', () => {
    const { announcement } = paymentTo(alice, 7)
    const metadata = new Uint8Array([(announcement.metadata[0] + 1) % 256])
    expect(scanAs(alice, [{ ...announcement, metadata }])).toEqual([])
  })

  it('rejects a matching view tag with a different stealth address', () => {
    // Same ephemeral key and view tag, but the address belongs to someone else
    const { announcement } = paymentTo(alice, 8)
    const other = paymentTo(bob, 8).announcement.stealthAddress
    expect(scanAs(alice, [{ ...announcement, stealthAddress: other }])).toEqual([])
  })

  it('skips view-tag collisions from other recipients', () => {
    // Payments to bob whose view tag, as alice computes it, matches by chance (1 in 256)
    const collisions: Announcement[] = []
    for (let i = 1000; collisions.length < 2; i++) {
      const ephemeral = secp256k1.getPublicKey(ephemeralKey(i), true)
      const aliceTag = computeErc5564ViewTag(ephemeral, alice.viewingPrivateKey)
      if (aliceTag === computeErc5564ViewTag(ephemeral, bob.viewingPrivateKey)) {
        collisions.push(paymentTo(bob, i).announcement)
      }
    }
    expect(scanAs(alice, collisions)).toEqual([])
    expect(scanAs(bob, collisions)).toHaveLength(2)
  }, 30_000)

  it('skips malformed announcements and keeps scanning', () => {
    const good = paymentTo(alice, 9).announcement
    const notOnCurve = new Uint8Array(33)
    notOnCurve[0] = 0x02
    notOnCurve.fill(0xff, 1)
    const malformed: Announcement[] = [
      { ...good, metadata: new Uint8Array() },
      { ...good, ephemeralPubKey: good.ephemeralPubKey.slice(1) },
      { ...good, ephemeralPubKey: new Uint8Array(33) },
      { ...good, ephemeralPubKey: notOnCurve },
      { ...good, stealthAddress: '' as `0x${string}` },
      { ...good, metadata: undefined as unknown as Uint8Array },
    ]
    expect(scanAs(alice, [...malformed, good])).toHaveLength(1)
  })

  it.each([
    ['zero', new Uint8Array(32), 'cannot be zero'],
    ['the curve order', hexToBytes(ORDER.toString(16)), 'less than curve order'],
    ['above the curve order', hexToBytes((ORDER + 1n).toString(16)), 'less than curve order'],
    ['31 bytes', new Uint8Array(31).fill(1), 'must be 32 bytes'],
  ])('throws for a viewing key that is %s', (_, key, message) => {
    const { announcement } = paymentTo(alice, 10)
    expect(() => scanErc5564Announcements([announcement], alice.spendingPublicKey, key)).toThrow(
      message
    )
    expect(() => scanErc5564Announcements([], alice.spendingPublicKey, key)).toThrow(message)
  })

  it('throws when given the spending private key or a point off the curve', () => {
    const scanWith = (key: Uint8Array) => () =>
      scanErc5564Announcements([], key, alice.viewingPrivateKey)
    expect(scanWith(alice.spendingPrivateKey)).toThrow('Spending public key must be 33 bytes')
    expect(scanWith(new Uint8Array(33))).toThrow('Spending public key is not a valid')
  })
})

describe('checkErc5564Announcement', () => {
  it('returns the payment for these keys and null for others', () => {
    const { announcement, sent } = paymentTo(alice, 11)
    const found = checkErc5564Announcement(
      announcement,
      alice.spendingPublicKey,
      alice.viewingPrivateKey
    )
    expect(found?.stealthAddress).toBe(sent.stealthAddress)
    expect(
      checkErc5564Announcement(announcement, bob.spendingPublicKey, bob.viewingPrivateKey)
    ).toBeNull()
  })

  it('throws for an invalid key instead of returning null', () => {
    const { announcement } = paymentTo(alice, 12)
    expect(() =>
      checkErc5564Announcement(announcement, new Uint8Array(32), alice.viewingPrivateKey)
    ).toThrow('Spending public key must be 33 bytes')
  })
})

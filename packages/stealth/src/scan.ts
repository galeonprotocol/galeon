/**
 * ERC-5564 announcement scanning.
 *
 * Recipients scan on-chain announcements to find payments sent to them. The
 * view tag in the first metadata byte skips 255 of 256 announcements that
 * belong to someone else after one ECDH each.
 *
 * A scan takes the viewing private key and the spending public key, never the
 * spending private key, so it can run on a device that cannot spend. To spend a
 * payment, call `deriveErc5564StealthPrivateKey` with its `ephemeralPubKey`.
 */

import { computeErc5564StealthAddress, computeErc5564ViewTag, validatePrivateKey } from './erc5564'
import { assertCompressedPoint } from './meta-address'
import type { Announcement, ScannedPayment } from './types'

/** True if the announcement has a view tag, a 33-byte ephemeral key and an address. */
function isWellFormed(announcement: Announcement): boolean {
  return (
    announcement.metadata instanceof Uint8Array &&
    announcement.metadata.length >= 1 &&
    announcement.ephemeralPubKey instanceof Uint8Array &&
    announcement.ephemeralPubKey.length === 33 &&
    typeof announcement.stealthAddress === 'string' &&
    announcement.stealthAddress.length > 0
  )
}

/**
 * Match one announcement against keys that were already validated. Returns
 * null for announcements that are malformed, carry an invalid curve point, or
 * belong to someone else, so adversarial input cannot stop a scan.
 */
function matchAnnouncement(
  announcement: Announcement,
  spendingPublicKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): ScannedPayment | null {
  if (!isWellFormed(announcement)) {
    return null
  }

  let stealthAddress: `0x${string}`
  try {
    const viewTag = computeErc5564ViewTag(announcement.ephemeralPubKey, viewingPrivateKey)
    if (announcement.metadata[0] !== viewTag) {
      return null
    }
    stealthAddress = computeErc5564StealthAddress(
      announcement.ephemeralPubKey,
      spendingPublicKey,
      viewingPrivateKey
    )
  } catch {
    // The ephemeral key is not a point on the curve
    return null
  }

  // A view tag matches by chance once in 256 announcements: compare addresses
  if (stealthAddress !== announcement.stealthAddress.toLowerCase()) {
    return null
  }

  return {
    stealthAddress,
    ephemeralPubKey: announcement.ephemeralPubKey,
    metadata: announcement.metadata,
    txHash: announcement.txHash,
    blockNumber: announcement.blockNumber,
  }
}

function validateRecipientKeys(spendingPublicKey: Uint8Array, viewingPrivateKey: Uint8Array): void {
  assertCompressedPoint(spendingPublicKey, 'Spending public key')
  validatePrivateKey(viewingPrivateKey, 'Viewing private key')
}

/**
 * Scan announcements for payments to these keys.
 *
 * Skips malformed announcements, filters by view tag, then derives the
 * stealth address and keeps the announcements whose address matches.
 *
 * @param announcements - On-chain announcements to scan
 * @param spendingPublicKey - Recipient's 33-byte compressed spending public key
 * @param viewingPrivateKey - Recipient's 32-byte viewing private key in [1, n-1]
 * @returns Payments belonging to these keys
 * @throws Error if a key is invalid
 */
export function scanErc5564Announcements(
  announcements: Announcement[],
  spendingPublicKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): ScannedPayment[] {
  validateRecipientKeys(spendingPublicKey, viewingPrivateKey)

  const payments: ScannedPayment[] = []
  for (const announcement of announcements) {
    const payment = matchAnnouncement(announcement, spendingPublicKey, viewingPrivateKey)
    if (payment !== null) payments.push(payment)
  }
  return payments
}

/**
 * Check one announcement against these keys.
 *
 * @returns Payment details if it belongs to these keys, null otherwise
 * @throws Error if a key is invalid
 */
export function checkErc5564Announcement(
  announcement: Announcement,
  spendingPublicKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): ScannedPayment | null {
  validateRecipientKeys(spendingPublicKey, viewingPrivateKey)
  return matchAnnouncement(announcement, spendingPublicKey, viewingPrivateKey)
}

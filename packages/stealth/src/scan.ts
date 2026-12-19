/**
 * ERC-5564 announcement scanning.
 *
 * Recipients scan on-chain announcements to find payments sent to them. The
 * view tag in the first metadata byte skips 255 of 256 announcements that
 * belong to someone else after one ECDH each.
 */

import {
  computeErc5564ViewTag,
  deriveErc5564StealthPrivateKey,
  validatePrivateKey,
} from './erc5564'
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
  spendingPrivateKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): ScannedPayment | null {
  if (!isWellFormed(announcement)) {
    return null
  }

  let derived: { stealthAddress: `0x${string}`; stealthPrivateKey: Uint8Array }
  try {
    const viewTag = computeErc5564ViewTag(announcement.ephemeralPubKey, viewingPrivateKey)
    if (announcement.metadata[0] !== viewTag) {
      return null
    }
    derived = deriveErc5564StealthPrivateKey(
      announcement.ephemeralPubKey,
      spendingPrivateKey,
      viewingPrivateKey
    )
  } catch {
    // The ephemeral key is not a point on the curve
    return null
  }

  // A view tag matches by chance once in 256 announcements: compare addresses
  if (derived.stealthAddress !== announcement.stealthAddress.toLowerCase()) {
    return null
  }

  return {
    stealthAddress: derived.stealthAddress,
    stealthPrivateKey: derived.stealthPrivateKey,
    metadata: announcement.metadata,
    txHash: announcement.txHash,
    blockNumber: announcement.blockNumber,
  }
}

function validateRecipientKeys(
  spendingPrivateKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): void {
  validatePrivateKey(spendingPrivateKey, 'Spending private key')
  validatePrivateKey(viewingPrivateKey, 'Viewing private key')
}

/**
 * Scan announcements for payments to these keys.
 *
 * Skips malformed announcements, filters by view tag, then derives the
 * stealth address and keeps the announcements whose address matches.
 *
 * @param announcements - On-chain announcements to scan
 * @param spendingPrivateKey - Recipient's 32-byte spending private key in [1, n-1]
 * @param viewingPrivateKey - Recipient's 32-byte viewing private key in [1, n-1]
 * @returns Payments belonging to these keys
 * @throws Error if a private key is invalid
 */
export function scanErc5564Announcements(
  announcements: Announcement[],
  spendingPrivateKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): ScannedPayment[] {
  validateRecipientKeys(spendingPrivateKey, viewingPrivateKey)

  const payments: ScannedPayment[] = []
  for (const announcement of announcements) {
    const payment = matchAnnouncement(announcement, spendingPrivateKey, viewingPrivateKey)
    if (payment !== null) payments.push(payment)
  }
  return payments
}

/**
 * Check one announcement against these keys.
 *
 * @returns Payment details if it belongs to these keys, null otherwise
 * @throws Error if a private key is invalid
 */
export function checkErc5564Announcement(
  announcement: Announcement,
  spendingPrivateKey: Uint8Array,
  viewingPrivateKey: Uint8Array
): ScannedPayment | null {
  validateRecipientKeys(spendingPrivateKey, viewingPrivateKey)
  return matchAnnouncement(announcement, spendingPrivateKey, viewingPrivateKey)
}

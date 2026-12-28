// SPDX-License-Identifier: GPL-3.0-or-later
// Synchronous HPKE base-mode open (RFC 9180) for the envelope suite:
// DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, ChaCha20-Poly1305. Only the first message.
import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { expand, extract } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes, utf8ToBytes } from './bytes.js'
import { check } from './errors.js'
import type { X25519 } from './x25519.js'

const VERSION = utf8ToBytes('HPKE-v1')
const KEM_ID = Uint8Array.of(0x00, 0x20)
const KEM_SUITE = concatBytes(utf8ToBytes('KEM'), KEM_ID)
const SUITE = concatBytes(utf8ToBytes('HPKE'), KEM_ID, Uint8Array.of(0, 1), Uint8Array.of(0, 3))
const EMPTY = new Uint8Array(0)

const labeledExtract = (suite: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array) =>
  extract(sha256, concatBytes(VERSION, suite, utf8ToBytes(label), ikm), salt)

function labeledExpand(
  suite: Uint8Array,
  prk: Uint8Array,
  label: string,
  info: Uint8Array,
  size: number
): Uint8Array {
  const head = Uint8Array.of(size >> 8, size & 0xff)
  return expand(sha256, prk, concatBytes(head, VERSION, suite, utf8ToBytes(label), info), size)
}

/** Key schedule context of base mode for a fixed `info`. Computed once per opener. */
export function scheduleContext(info: Uint8Array): Uint8Array {
  const pskId = labeledExtract(SUITE, EMPTY, 'psk_id_hash', EMPTY)
  const infoHash = labeledExtract(SUITE, EMPTY, 'info_hash', info)
  return concatBytes(Uint8Array.of(0), pskId, infoHash)
}

/** A recipient's private and public X25519 key, with the backend that uses them. */
export interface RecipientKey {
  readonly x25519: X25519
  readonly secret: Uint8Array
  readonly pub: Uint8Array
  /** From {@link scheduleContext}. */
  readonly context: Uint8Array
}

export function recipientKey(x: X25519, secret: Uint8Array, info: Uint8Array): RecipientKey {
  check(secret.length === 32, 'viewing key')
  return { x25519: x, secret, pub: x.publicKey(secret), context: scheduleContext(info) }
}

/**
 * Opens the first message sealed to `key` under encapsulated key `enc`. Returns `null` when
 * it does not open: a low-order `enc` or a failed tag both mean the envelope is not ours.
 */
export function openFirst(
  key: RecipientKey,
  enc: Uint8Array,
  ct: Uint8Array,
  aad: Uint8Array
): Uint8Array | null {
  check(enc.length === 32, 'length')
  const dh = key.x25519.shared(key.secret, enc)
  if (!dh) return null
  const prk = labeledExtract(KEM_SUITE, EMPTY, 'eae_prk', dh)
  const shared = labeledExpand(KEM_SUITE, prk, 'shared_secret', concatBytes(enc, key.pub), 32)
  const secret = labeledExtract(SUITE, shared, 'secret', EMPTY)
  const aeadKey = labeledExpand(SUITE, secret, 'key', key.context, 32)
  const nonce = labeledExpand(SUITE, secret, 'base_nonce', key.context, 12)
  try {
    return chacha20poly1305(aeadKey, nonce, aad).decrypt(ct)
  } catch (err) {
    // A wrong tag is an envelope for someone else. Anything else is a broken cipher.
    if (err instanceof Error && err.message === 'invalid tag') return null
    throw err
  }
}

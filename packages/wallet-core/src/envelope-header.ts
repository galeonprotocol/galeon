// SPDX-License-Identifier: GPL-3.0-or-later
// Envelope header: version (1) | KEM id (1) | enc (32) | nonce (32). The whole header is
// bound to the ciphertext as associated data, so neither id can be changed after sealing.
import { concatBytes, uint } from './bytes.js'
import { check } from './errors.js'

/** Format version of the envelope layout. Version 1 had no KEM id and is not read. */
export const ENVELOPE_VERSION = 2

/**
 * Key-encapsulation ids. Only `X25519` is implemented. The others are reserved so that
 * later suites fit the same format and seed restore; envelopes that carry them are rejected
 * with `envelope kem` until they are implemented.
 */
export const ENVELOPE_KEM = Object.freeze({
  /** HPKE base mode: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, ChaCha20-Poly1305. */
  X25519: 0x01,
  /** Reserved: hybrid HPKE with X25519 and ML-KEM. Not implemented. */
  X25519_MLKEM: 0x02,
  /** Reserved: a self-note sealed with a symmetric key derived from the seed. No KEM. */
  SELF: 0x03,
})
export type EnvelopeKem = (typeof ENVELOPE_KEM)[keyof typeof ENVELOPE_KEM]

/** KEM ids this package can open. */
const OPENS: ReadonlySet<number> = new Set([ENVELOPE_KEM.X25519])

const ENC = 32
const NONCE = 32
/** Header size in bytes for the X25519 suite. */
export const HEADER_SIZE = 2 + ENC + NONCE

/** Builds the header of an X25519 envelope. */
export function envelopeHeader(enc: Uint8Array, nonce: Uint8Array): Uint8Array {
  check(enc.length === ENC && nonce.length === NONCE, 'length')
  return concatBytes(uint(ENVELOPE_VERSION, 1), uint(ENVELOPE_KEM.X25519, 1), enc, nonce)
}

/**
 * Checks the version and KEM id in the first two bytes. Throws `envelope version` or
 * `envelope kem` for any value this package can't open, reserved ids included.
 */
export function checkIds(b: Uint8Array): void {
  check(b.length >= 2, 'length')
  check(b[0] === ENVELOPE_VERSION, 'envelope version')
  check(OPENS.has(b[1]), 'envelope kem')
}

/** The parts of an envelope an opener needs. */
export interface EnvelopeParts {
  readonly header: Uint8Array
  readonly enc: Uint8Array
  readonly ct: Uint8Array
}

/** Splits an envelope after checking its ids. Views into `b`, not copies. */
export function envelopeParts(b: Uint8Array): EnvelopeParts {
  checkIds(b)
  check(b.length > HEADER_SIZE, 'length')
  return {
    header: b.subarray(0, HEADER_SIZE),
    enc: b.subarray(2, 2 + ENC),
    ct: b.subarray(HEADER_SIZE),
  }
}

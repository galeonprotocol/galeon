// SPDX-License-Identifier: GPL-3.0-or-later
// What a viewing key makes of 88 bytes of the compact list: HPKE's key schedule (RFC 9180) without
// its tag. This use has had no cryptographic review, so it is here for the tests and not in src.
import { chacha20 } from '@noble/ciphers/chacha.js'
import { x25519 } from '@noble/curves/ed25519.js'
import { expand, extract } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { type CompactOutput } from '../src/index.js'
import { concatBytes, toBigInt, toHex, uint, utf8ToBytes } from '../src/bytes.js'

const KEM = concatBytes(utf8ToBytes('KEM'), uint(0x20, 2))
const SUITE = concatBytes(utf8ToBytes('HPKE'), uint(0x20, 2), uint(1, 2), uint(3, 2))
const NONE = new Uint8Array(0)
const labeled = (suite: Uint8Array, name: string, x: Uint8Array) =>
  concatBytes(utf8ToBytes('HPKE-v1'), suite, utf8ToBytes(name), x)
const draw = (suite: Uint8Array, salt: Uint8Array, name: string, x: Uint8Array) =>
  extract(sha256, labeled(suite, name, x), salt)
const grow = (suite: Uint8Array, key: Uint8Array, name: string, x: Uint8Array, size: number) =>
  expand(sha256, key, concatBytes(uint(size, 2), labeled(suite, name, x)), size)

export interface Hint {
  readonly value: bigint
  /** First 8 bytes of the token, in hex. */
  readonly token: string
}

/** The amount and token that `part` says, if it was sealed to `secret`. Otherwise noise. */
export function hintOf(
  secret: Uint8Array,
  { enc, part }: CompactOutput,
  pub: Uint8Array = x25519.getPublicKey(secret)
): Hint {
  if (!enc || !part) throw new Error('read in full')
  const dh = x25519.getSharedSecret(secret, enc)
  const shared = grow(
    KEM,
    draw(KEM, NONE, 'eae_prk', dh),
    'shared_secret',
    concatBytes(enc, pub),
    32
  )
  const info = draw(SUITE, NONE, 'info_hash', utf8ToBytes('Galeon/v1'))
  const context = concatBytes(uint(0, 1), draw(SUITE, NONE, 'psk_id_hash', NONE), info)
  const base = draw(SUITE, shared, 'secret', NONE)
  const key = grow(SUITE, base, 'key', context, 32)
  const nonce = grow(SUITE, base, 'base_nonce', context, 12)
  // The first block is the tag's. Bytes 32 to 55 of the message are in the next one.
  const text = chacha20(key, nonce, concatBytes(new Uint8Array(32), part), undefined, 1)
  return { value: toBigInt(text.subarray(32, 48)), token: toHex(text.subarray(48, 56)) }
}

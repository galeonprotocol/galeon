// SPDX-License-Identifier: GPL-3.0-or-later
// HPKE suite: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, ChaCha20-Poly1305.
import { Chacha20Poly1305 } from '@hpke/chacha20poly1305'
import { type AeadEncryptionContext, type AeadInterface, CipherSuite, HkdfSha256 } from '@hpke/core'
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519'
import { toHex } from './bytes.js'
import { check } from './errors.js'

type Bytes = ArrayBufferLike | ArrayBufferView
const view = (b: Bytes): Uint8Array =>
  ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b)

/** Runs the inverse on the sender side while the one-use key is available. */
class CheckedAead implements AeadInterface {
  readonly #inner = new Chacha20Poly1305()
  readonly id = this.#inner.id
  readonly keySize = this.#inner.keySize
  readonly nonceSize = this.#inner.nonceSize
  readonly tagSize = this.#inner.tagSize

  createEncryptionContext(key: Bytes): AeadEncryptionContext {
    const inner = this.#inner.createEncryptionContext(key)
    return {
      open: (iv, data, aad) => inner.open(iv, data, aad),
      seal: async (iv, data, aad) => {
        const ct = await inner.seal(iv, data, aad)
        const back = await inner.open(iv, ct, aad)
        check(toHex(new Uint8Array(back)) === toHex(view(data)), 'sender round trip')
        return ct
      },
    }
  }
}

export const kem = new DhkemX25519HkdfSha256()
export const suite = new CipherSuite({ kem, kdf: new HkdfSha256(), aead: new CheckedAead() })

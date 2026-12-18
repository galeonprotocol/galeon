// SPDX-License-Identifier: GPL-3.0-or-later
// Ways to open many envelopes for one viewing key. All give the same plaintexts.
import { randomBytes, toHex } from './bytes.js'
import { ENVELOPE_INFO, type OpenJob, hpkeOpen } from './envelope.js'
import { kem, suite } from './envelope-suite.js'
import { check } from './errors.js'
import { openFirst, recipientKey } from './hpke-open.js'
import { type X25519, nobleX25519 } from './x25519.js'

/** Opens a batch of envelopes. Each result is the plaintext, or `null` if not for this key. */
export interface EnvelopeOpener {
  openAll(view: CryptoKeyPair, jobs: readonly OpenJob[]): Promise<(Uint8Array | null)[]>
}

/**
 * Copy of the raw X25519 secret of a viewing key pair, for the call that needs it. A copy,
 * because the library may return its own buffer and callers wipe this one.
 */
export async function viewingSecret(view: CryptoKeyPair): Promise<Uint8Array> {
  return new Uint8Array(await kem.serializePrivateKey(view.privateKey)).slice()
}

/** Opens in this thread with a synchronous X25519 backend. The default uses pure JS. */
export function localOpener(x: X25519 = nobleX25519): EnvelopeOpener {
  return {
    async openAll(view, jobs) {
      const secret = await viewingSecret(view)
      try {
        const key = recipientKey(x, secret, ENVELOPE_INFO)
        return jobs.map((j) => openFirst(key, j.enc, j.ct, j.aad))
      } finally {
        secret.fill(0)
      }
    },
  }
}

/** Opens one envelope at a time with the HPKE library, as the wallet did before batching. */
export const hpkeOpener: EnvelopeOpener = {
  async openAll(view, jobs) {
    const out: (Uint8Array | null)[] = []
    for (const j of jobs) out.push(await hpkeOpen(view, j))
    return out
  },
}

/**
 * Seals a test message to `view` with the HPKE library and opens it through `opener`, along
 * with a copy whose bound data was changed. Throws `opener` unless the first gives the message
 * back and the copy gives `null`, so a broken backend fails the scan instead of finding no
 * notes. Errors the opener throws are passed on.
 */
export async function checkOpener(opener: EnvelopeOpener, view: CryptoKeyPair): Promise<void> {
  const message = randomBytes(32)
  const aad = randomBytes(32)
  const sender = await suite.createSenderContext({
    recipientPublicKey: view.publicKey,
    info: ENVELOPE_INFO,
  })
  const ct = new Uint8Array(await sender.seal(message, aad))
  const enc = new Uint8Array(sender.enc)
  const changed = aad.map((x, i) => (i === 0 ? x ^ 1 : x))
  const out: unknown = await opener.openAll(view, [
    { enc, ct, aad },
    { enc, ct, aad: changed },
  ])
  const ok =
    Array.isArray(out) &&
    out.length === 2 &&
    out[0] instanceof Uint8Array &&
    toHex(out[0]) === toHex(message) &&
    out[1] === null
  check(ok, 'opener')
}

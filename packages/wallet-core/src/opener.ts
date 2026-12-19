// SPDX-License-Identifier: GPL-3.0-or-later
// Ways to open many envelopes for one viewing key. All give the same plaintexts.
import { concatBytes, randomBytes, toHex } from './bytes.js'
import { ENVELOPE_INFO, type OpenJob, hpkeOpen } from './envelope.js'
import { ENVELOPE_KEM, envelopeHeader, envelopeParts } from './envelope-header.js'
import { kem, suite } from './envelope-suite.js'
import { check } from './errors.js'
import { openFirst, recipientKey } from './hpke-open.js'
import { type X25519, nobleX25519 } from './x25519.js'

/** Opens a batch of envelopes. Each result is the plaintext, or `null` if not for this key. */
export interface EnvelopeOpener {
  openAll(view: CryptoKeyPair, jobs: readonly OpenJob[]): Promise<(Uint8Array | null)[]>
  /**
   * Optional: tests every backend the opener splits batches across, such as each worker of
   * a pool, and throws `opener` if one gives a wrong result. {@link checkOpener} calls it.
   */
  check?(view: CryptoKeyPair): Promise<void>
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

/** A test message sealed to a viewing key, and a check of what an opener made of it. */
export interface OpenerTest {
  /** The sealed message, then a copy whose bound header has another KEM id. */
  readonly jobs: readonly OpenJob[]
  /** Throws `opener` unless `out` is the message and then `null`. */
  verify(out: unknown): void
}

/**
 * Seals a fresh test message to `view` with the HPKE library, in the envelope layout: the
 * current header, bound as associated data, then the ciphertext. The jobs come from the same
 * header parser a scan uses, so a header the parser misreads fails the check too.
 */
export async function openerTest(view: CryptoKeyPair): Promise<OpenerTest> {
  const message = randomBytes(32)
  const prefix = randomBytes(32)
  const sender = await suite.createSenderContext({
    recipientPublicKey: view.publicKey,
    info: ENVELOPE_INFO,
  })
  const head = envelopeHeader(new Uint8Array(sender.enc), randomBytes(32))
  const ct = new Uint8Array(await sender.seal(message, concatBytes(prefix, head)))
  const { header, enc, ct: body } = envelopeParts(concatBytes(head, ct))
  const aad = concatBytes(prefix, header)
  const changed = aad.slice()
  changed[prefix.length + 1] = ENVELOPE_KEM.X25519_MLKEM
  return {
    jobs: [
      { enc, ct: body, aad },
      { enc, ct: body, aad: changed },
    ],
    verify(out) {
      const ok =
        Array.isArray(out) &&
        out.length === 2 &&
        out[0] instanceof Uint8Array &&
        toHex(out[0]) === toHex(message) &&
        out[1] === null
      check(ok, 'opener')
    },
  }
}

/**
 * Opens an {@link openerTest} through `opener`, then runs the opener's own `check`, if it has
 * one, for backends a single batch does not reach. Throws `opener` on a wrong result, so a
 * broken backend fails the scan instead of finding no notes. Errors the opener throws are
 * passed on.
 */
export async function checkOpener(opener: EnvelopeOpener, view: CryptoKeyPair): Promise<void> {
  const test = await openerTest(view)
  test.verify(await opener.openAll(view, test.jobs))
  await opener.check?.(view)
}

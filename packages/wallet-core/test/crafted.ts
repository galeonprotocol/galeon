// SPDX-License-Identifier: GPL-3.0-or-later
// Envelopes that `seal` would refuse to make.
import { type Note, type Role, ROLES, domain, viewingKem } from '../src/index.js'
import { concatBytes, fromHex, randomBytes, toHex, uint } from '../src/bytes.js'
import { envelopeHeader } from '../src/envelope-header.js'
import { suite } from '../src/envelope-suite.js'
import { CONFIG } from './fixture.js'

/** Plaintext layout of an envelope, with any field value. */
export function plaintext(n: Note): Uint8Array {
  return concatBytes(
    uint(n.secret, 32),
    uint(n.value, 16),
    uint(n.token, 20),
    uint(n.label, 32),
    uint(n.origin, 32),
    fromHex(n.id),
    fromHex(n.source.tx),
    uint(n.source.index, 4),
    uint(n.parent, 32)
  )
}

/** Encrypts any plaintext to `pub` for slot 0 of commitment `cm`. Checks nothing. */
export async function encrypt(
  pub: string,
  plain: Uint8Array,
  cm: bigint,
  role: Role = 'deposit'
): Promise<string> {
  const recipientPublicKey = await viewingKem.deserializePublicKey(fromHex(pub))
  const info = new TextEncoder().encode('Galeon/v1')
  const sender = await suite.createSenderContext({ recipientPublicKey, info })
  const header = envelopeHeader(new Uint8Array(sender.enc), randomBytes(32))
  const aad = concatBytes(
    domain(CONFIG),
    uint(ROLES.indexOf(role), 1),
    uint(0, 2),
    uint(cm),
    header
  )
  return toHex(concatBytes(header, new Uint8Array(await sender.seal(plain, aad))))
}

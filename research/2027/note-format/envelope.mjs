// SPDX-License-Identifier: GPL-3.0-or-later
import { randomBytes } from 'node:crypto'
import { CipherSuite, HkdfSha256, OpenError, DecapError } from '@hpke/core'
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519'
import { Chacha20Poly1305 } from '@hpke/chacha20poly1305'
import { check, field, H, pre, commitment, width } from './field.mjs'
import { uint, raw, hex, num, domain, profile, depositId } from './public.mjs'

// Run the library's inverse on the sender side while the one-use key is available.
class CheckedAEAD extends Chacha20Poly1305 {
  createEncryptionContext(key) {
    const cipher = super.createEncryptionContext(key)
    const seal = cipher.seal.bind(cipher)
    cipher.seal = async (iv, bytes, aad) => {
      const ct = await seal(iv, bytes, aad)
      check(hex(await cipher.open(iv, ct, aad)) === hex(bytes), 'sender round trip')
      return ct
    }
    return cipher
  }
}
export const kem = new DhkemX25519HkdfSha256()
const suite = new CipherSuite({ kem, kdf: new HkdfSha256(), aead: new CheckedAEAD() })
const info = Buffer.from('Galeon/v1')
export const size = 1 + 32 + 32 + 4 * width + 16 + 20 + 64 + 4 + 16
export const none = { tx: '00'.repeat(32), index: 0 }
const roles = ['deposit', 'transfer', 'asp']
function aad(p, role, slot, cm, header) {
  check(roles.includes(role), 'role')
  return Buffer.concat([domain(p), uint(roles.indexOf(role), 1), uint(slot, 2), uint(cm), header])
}
function encode(n) {
  return Buffer.concat([
    uint(n.secret),
    uint(n.value, 16),
    uint(n.token, 20),
    uint(n.label),
    uint(n.origin),
    raw(n.id),
    raw(n.source.tx),
    uint(n.source.index, 4),
    uint(n.parent),
  ])
}
function decode(bytes) {
  let i = 0
  function take(len) {
    const part = bytes.subarray(i, i + len)
    i += len
    return part
  }
  const f = () => field(num(take(width)))
  return {
    secret: f(),
    value: num(take(16)),
    token: num(take(20)),
    label: f(),
    origin: f(),
    id: hex(take(32)),
    source: { tx: hex(take(32)), index: Number(num(take(4))) },
    parent: f(),
  }
}
function validate(n, role, cm) {
  check(n.token === profile.token && n.id === depositId(H(n.origin, n.label)), 'lineage')
  if (role === 'asp') {
    check(
      H(n.parent, n.token, n.value, 0n) === n.origin &&
        H(n.origin, n.secret) === n.label &&
        H(n.origin, n.label) === cm,
      'ASP opening'
    )
  } else {
    check(commitment(n) === cm, 'note opening')
    if (role === 'deposit') check(pre(n) === n.origin && n.parent === 0n, 'deposit opening')
  }
  return n
}
export async function encrypt(n, role, slot, cm, registered) {
  check(registered?.length === 64 && num(raw(registered)) !== 0n, 'unregistered')
  const recipientPublicKey = await kem.deserializePublicKey(raw(registered))
  const sender = await suite.createSenderContext({ recipientPublicKey, info })
  const header = Buffer.concat([uint(1, 1), Buffer.from(sender.enc), randomBytes(32)])
  const ct = await sender.seal(encode(n), aad(profile, role, slot, cm, header))
  const wire = Buffer.concat([header, Buffer.from(ct)])
  check(wire.length === size, 'length')
  return hex(wire)
}
export async function seal(n, role, slot, cm, registered) {
  const sent = { ...decode(encode(n)), owner: n.owner }
  // A received note with a false history must stay spendable, so its change is not refused here.
  if (role === 'transfer') check(commitment(sent) === cm, 'note opening')
  else validate(sent, role, cm)
  return encrypt(n, role, slot, cm, registered)
}
export function header(wire) {
  check(typeof wire === 'string' && wire.length === 2 * size && /^[0-9a-f]+$/.test(wire), 'length')
  check(wire.startsWith('01'), 'version')
}
async function decrypt(wire, who, role, slot, cm, p) {
  header(wire)
  const b = raw(wire)
  const params = { recipientKey: who.view, info, enc: b.subarray(1, 33) }
  try {
    const pt = await suite.open(params, b.subarray(65), aad(p, role, slot, cm, b.subarray(0, 65)))
    return { ...decode(Buffer.from(pt)), owner: who.owner }
  } catch (err) {
    if (err instanceof OpenError || err instanceof DecapError) throw new Error('authentication')
    throw err
  }
}
export async function open(wire, who, role, slot, cm, p = profile) {
  return validate(await decrypt(wire, who, role, slot, cm, p), role, cm)
}
// Checks only that the owner can spend the note. What it says about its history is checked later.
export async function read(wire, who, role, slot, cm) {
  const n = await decrypt(wire, who, role, slot, cm, profile)
  check(n.token === profile.token && commitment(n) === cm, 'note opening')
  return n
}

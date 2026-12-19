// SPDX-License-Identifier: GPL-3.0-or-later
// Encrypted note envelopes. Layout: header (version, KEM id, enc, nonce) | ciphertext.
import { DecapError, DeserializeError, HpkeError, OpenError } from '@hpke/core'
import { concatBytes, fromHex, randomBytes, toBigInt, toHex, uint, utf8ToBytes } from './bytes.js'
import { type VaultConfig, depositId, domain, vaultConfig } from './config.js'
import { HEADER_SIZE, checkIds, envelopeHeader, envelopeParts } from './envelope-header.js'
import { kem, suite } from './envelope-suite.js'
import { check } from './errors.js'
import { FIELD_BYTES, H, field } from './field.js'
import { type Note, commitment, precommitment } from './notes.js'

const W = FIELD_BYTES
const INFO = utf8ToBytes('Galeon/v1')
/** Plaintext: secret, value, token, label, origin, id, source tx, source index, parent. */
const PLAIN = W + 16 + 20 + W + W + 32 + 32 + 4 + W
/** Envelope size in bytes. */
export const ENVELOPE_SIZE = HEADER_SIZE + PLAIN + 16

export const ROLES = ['deposit', 'transfer', 'asp'] as const
export type Role = (typeof ROLES)[number]

/** Whoever opens an envelope: a viewing key pair and, for notes, the owner it belongs to. */
export interface EnvelopeRecipient {
  readonly view: CryptoKeyPair
  readonly owner?: bigint
}

function aad(c: VaultConfig, role: Role, slot: number, cm: bigint, header: Uint8Array) {
  check(ROLES.includes(role), 'role')
  return concatBytes(domain(c), uint(ROLES.indexOf(role), 1), uint(slot, 2), uint(cm, W), header)
}

function encode(n: Note): Uint8Array {
  return concatBytes(
    uint(n.secret, W),
    uint(n.value, 16),
    uint(n.token, 20),
    uint(n.label, W),
    uint(n.origin, W),
    fromHex(n.id),
    fromHex(n.source.tx),
    uint(n.source.index, 4),
    uint(n.parent, W)
  )
}

function decode(bytes: Uint8Array, owner: bigint): Note {
  let i = 0
  const take = (len: number): Uint8Array => bytes.subarray(i, (i += len))
  const f = (): bigint => field(toBigInt(take(W)))
  return {
    owner,
    secret: f(),
    value: toBigInt(take(16)),
    token: toBigInt(take(20)),
    label: f(),
    origin: f(),
    id: toHex(take(32)),
    source: { tx: toHex(take(32)), index: Number(toBigInt(take(4))) },
    parent: f(),
  }
}

function validate(c: VaultConfig, n: Note, role: Role, cm: bigint): Note {
  check(n.token === c.token && n.id === depositId(c, H(n.origin, n.label)), 'lineage')
  if (role === 'asp') {
    const ok =
      H(n.parent, n.token, n.value, 0n) === n.origin &&
      H(n.origin, n.secret) === n.label &&
      H(n.origin, n.label) === cm
    check(ok, 'ASP opening')
  } else {
    check(commitment(n) === cm, 'note opening')
    if (role === 'deposit')
      check(precommitment(n) === n.origin && n.parent === 0n, 'deposit opening')
  }
  return n
}

/**
 * Checks the encoding, version, KEM id and size of an envelope without opening it. The ids
 * come before the size, since another version or suite may have another size.
 */
export function checkHeader(wire: unknown): asserts wire is string {
  const hex = typeof wire === 'string' && wire.length % 2 === 0 && /^[0-9a-f]+$/.test(wire)
  check(hex, 'length')
  checkIds(fromHex(wire.slice(0, 4)))
  check(wire.length === 2 * ENVELOPE_SIZE, 'length')
}

export interface SealTarget {
  readonly role: Role
  readonly slot: number
  readonly commitment: bigint
  /** Recipient's registered viewing key (`Registration.pub`). */
  readonly pub: string | null | undefined
}

/** Encrypts `n` to a registered viewing key. Checks the opening before it encrypts. */
export async function seal(config: VaultConfig, n: Note, to: SealTarget): Promise<string> {
  const c = vaultConfig(config)
  const pub = to.pub
  check(typeof pub === 'string' && /^[0-9a-f]{64}$/.test(pub) && /[^0]/.test(pub), 'unregistered')
  const recipientPublicKey = await kem.deserializePublicKey(fromHex(pub))
  const sender = await suite.createSenderContext({ recipientPublicKey, info: INFO })
  const enc = new Uint8Array(sender.enc)
  const header = envelopeHeader(enc, randomBytes(32))
  const bytes = encode(n)
  const back = decode(bytes, n.owner)
  // A transfer only has to open its commitment: change keeps its input's history as it is.
  if (to.role === 'transfer') check(commitment(back) === to.commitment, 'note opening')
  else validate(c, back, to.role, to.commitment)
  const ct = await sender.seal(bytes, aad(c, to.role, to.slot, to.commitment, header))
  const wire = concatBytes(header, new Uint8Array(ct))
  check(wire.length === ENVELOPE_SIZE, 'length')
  return toHex(wire)
}

export interface OpenTarget {
  readonly role: Role
  readonly slot: number
  readonly commitment: bigint
}

/**
 * Decrypts an envelope whose header was checked. Returns `null` when it does not decrypt
 * for this viewing key, binding and slot: the envelope belongs to someone else. Errors that
 * are not caused by the envelope, such as an unusable key or missing Web Crypto, are thrown.
 */
export async function decryptEnvelope(
  config: VaultConfig,
  wire: string,
  view: CryptoKeyPair,
  at: OpenTarget
): Promise<Uint8Array | null> {
  return hpkeOpen(view, envelopeJob(config, wire, at))
}

/** What opening one envelope takes: its encapsulated key, ciphertext and bound data. */
export interface OpenJob {
  readonly enc: Uint8Array
  readonly ct: Uint8Array
  readonly aad: Uint8Array
}

/** Splits an envelope whose header was checked into the parts an opener needs. */
export function envelopeJob(config: VaultConfig, wire: string, at: OpenTarget): OpenJob {
  const c = vaultConfig(config)
  const { header, enc, ct } = envelopeParts(fromHex(wire))
  return { enc, ct, aad: aad(c, at.role, at.slot, at.commitment, header) }
}

/** Opens one envelope with the HPKE library. `null` if it is not for this key. */
export async function hpkeOpen(view: CryptoKeyPair, job: OpenJob): Promise<Uint8Array | null> {
  const params = { recipientKey: view, info: INFO, enc: job.enc }
  try {
    return new Uint8Array(await suite.open(params, job.ct, job.aad))
  } catch (err) {
    // Only a failure caused by this envelope means it is not ours. Anything else is thrown.
    const notOurs =
      err instanceof OpenError || err instanceof DecapError || err instanceof DeserializeError
    if (notOurs) return null
    throw err
  }
}

/** HPKE `info` of every envelope. */
export const ENVELOPE_INFO: Uint8Array = INFO

/**
 * Encrypts a test message to the key and opens it. The library reports an unusable key the
 * same way as an envelope for someone else, so a scan checks its key before it starts.
 */
export async function checkViewingKey(view: CryptoKeyPair): Promise<void> {
  const message = randomBytes(32)
  let opened: Uint8Array | null = null
  try {
    const sender = await suite.createSenderContext({
      recipientPublicKey: view.publicKey,
      info: INFO,
    })
    const ct = await sender.seal(message)
    const params = { recipientKey: view, info: INFO, enc: sender.enc }
    opened = new Uint8Array(await suite.open(params, ct))
  } catch (err) {
    if (!(err instanceof HpkeError)) throw err
  }
  check(opened && toHex(opened) === toHex(message), 'viewing key')
}

/** Reads a decrypted plaintext. Rejects field elements at or above the modulus. */
export function decodeNote(plaintext: Uint8Array, owner: bigint): Note {
  check(plaintext.length === PLAIN, 'length')
  return decode(plaintext, owner)
}

/** Lineage fields of a note that opens its commitment: `null` if consistent, else a reason. */
export function lineageReason(config: VaultConfig, n: Note, role: Role): string | null {
  return lineageReasonOf(vaultConfig(config), n, role, () => precommitment(n))
}

/** {@link lineageReason} for a checked config, reusing the note's precommitment. */
export function lineageReasonOf(
  c: VaultConfig,
  n: Note,
  role: Role,
  pre: () => bigint
): string | null {
  if (n.id !== depositId(c, H(n.origin, n.label))) return 'lineage'
  if (role === 'deposit' && (pre() !== n.origin || n.parent !== 0n)) return 'deposit opening'
  return null
}

/** Decrypts and validates an envelope. Any key, binding or tag failure is `authentication`. */
export async function open(
  config: VaultConfig,
  wire: string,
  who: EnvelopeRecipient,
  at: OpenTarget
): Promise<Note> {
  const c = vaultConfig(config)
  checkHeader(wire)
  const pt = await decryptEnvelope(c, wire, who.view, at)
  check(pt, 'authentication')
  return validate(c, decodeNote(pt, who.owner ?? 0n), at.role, at.commitment)
}

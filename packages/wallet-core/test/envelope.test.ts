// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type DepositPlan,
  type Note,
  type Role,
  type WalletKeys,
  ENVELOPE_KEM,
  ENVELOPE_SIZE,
  ENVELOPE_VERSION,
  HEADER_SIZE,
  MODULUS,
  checkHeader,
  envelopeParts,
  aspPayload,
  commitment,
  deriveKeys,
  domain,
  open,
  planDeposit,
  planOutputs,
  seal,
  viewingKem,
} from '../src/index.js'
import { concatBytes, fromHex, randomBytes, toHex, uint } from '../src/bytes.js'
import { envelopeHeader } from '../src/envelope-header.js'
import { suite } from '../src/envelope-suite.js'
import { type Asp, CONFIG, PHRASE, makeAsp } from './fixture.js'
import { encrypt, plaintext } from './crafted.js'
import { rejection } from './helpers.js'

let w: WalletKeys
let asp: Asp
let plan: DepositPlan
let wire: string

const at = (slot = 0, role: Role = 'deposit') => ({ role, slot, commitment: plan.commitment })
const to = (n: Note = plan.note, role: Role = 'deposit') =>
  seal(CONFIG, n, { ...at(0, role), pub: w.registration.pub })
const flip = (hex: string, byte: number): string => {
  const b = Buffer.from(hex, 'hex')
  b[byte] ^= 1
  return b.toString('hex')
}
/** `hex` with byte `i` set to `value`. */
const setByte = (hex: string, i: number, value: number): string =>
  hex.slice(0, 2 * i) + value.toString(16).padStart(2, '0') + hex.slice(2 * i + 2)

beforeAll(async () => {
  w = await deriveKeys(PHRASE, CONFIG)
  asp = await makeAsp()
  plan = planDeposit(w, 1_000_000n, 0n)
  wire = await to()
})

describe('envelope', () => {
  it('has the fixed size and round-trips to the recipient', async () => {
    expect(wire.length).toBe(2 * ENVELOPE_SIZE)
    expect(ENVELOPE_SIZE).toBe(314)
    expect(await open(CONFIG, wire, w, at())).toEqual(plan.note)
  })

  it('starts with the version and the X25519 KEM id', () => {
    expect(ENVELOPE_VERSION).toBe(2)
    expect(ENVELOPE_KEM).toEqual({ X25519: 1, X25519_MLKEM: 2, SELF: 3 })
    expect(HEADER_SIZE).toBe(66)
    expect(wire.slice(0, 4)).toBe('0201')
    const parts = envelopeParts(fromHex(wire))
    expect(toHex(parts.header)).toBe(wire.slice(0, 2 * HEADER_SIZE))
    expect(toHex(parts.enc)).toBe(wire.slice(4, 68))
    expect(parts.ct).toHaveLength(ENVELOPE_SIZE - HEADER_SIZE)
  })

  it('round-trips the X25519 suite for a transfer', async () => {
    const [transfer] = planOutputs(w, plan.note, [{ owner: w.owner, value: 10n }])
    const cm = commitment(transfer)
    const target = { role: 'transfer' as const, slot: 1, commitment: cm }
    const sealed = await seal(CONFIG, transfer, { ...target, pub: w.registration.pub })
    expect(sealed.slice(2, 4)).toBe('01')
    expect(await open(CONFIG, sealed, w, target)).toEqual(transfer)
  })

  it('round-trips the ASP payload', async () => {
    const payload = aspPayload(plan)
    const sealed = await seal(CONFIG, payload, { ...at(0, 'asp'), pub: asp.pub })
    const opened = await open(CONFIG, sealed, asp, at(0, 'asp'))
    expect(opened.label).toBe(plan.note.label)
    expect(opened.secret).toBe(plan.depositSecret)
  })

  it('rejects a tampered ciphertext, header or nonce', async () => {
    for (const byte of [90, 5, 40, ENVELOPE_SIZE - 1]) {
      expect(await rejection(() => open(CONFIG, flip(wire, byte), w, at()))).toBe('authentication')
    }
  })

  it('rejects the wrong chain, vault, slot, role or commitment', async () => {
    const cases = [
      () => open({ ...CONFIG, chain: CONFIG.chain + 1n }, wire, w, at()),
      () => open({ ...CONFIG, vault: CONFIG.vault + 1n }, wire, w, at()),
      () => open(CONFIG, wire, w, at(1)),
      () => open(CONFIG, wire, w, at(0, 'transfer')),
      () => open(CONFIG, wire, w, { ...at(), commitment: plan.commitment + 1n }),
    ]
    for (const fn of cases) expect(await rejection(fn)).toBe('authentication')
  })

  it('rejects the wrong viewing key', async () => {
    const other = await deriveKeys(PHRASE, CONFIG, { index: 1 })
    expect(await rejection(() => open(CONFIG, wire, other, at()))).toBe('authentication')
  })

  it('rejects an unknown version, including the version 1 layout', async () => {
    for (const version of [0, 1, 3, 0xff]) {
      const changed = setByte(wire, 0, version)
      expect(await rejection(() => open(CONFIG, changed, w, at()))).toBe('envelope version')
    }
    const v1 = '01' + wire.slice(4)
    expect(await rejection(() => open(CONFIG, v1, w, at()))).toBe('envelope version')
  })

  it('rejects an unknown or reserved KEM id', async () => {
    const ids = [0, ENVELOPE_KEM.X25519_MLKEM, ENVELOPE_KEM.SELF, 4, 0xff]
    for (const id of ids) {
      const changed = setByte(wire, 1, id)
      expect(() => checkHeader(changed)).toThrow('envelope kem')
      expect(await rejection(() => open(CONFIG, changed, w, at()))).toBe('envelope kem')
      expect(() => envelopeParts(fromHex(changed))).toThrow('envelope kem')
    }
  })

  it('checks the ids before the size, since another suite may have another size', async () => {
    const longer = '0202' + wire.slice(4) + '00'.repeat(1000)
    expect(await rejection(() => open(CONFIG, longer, w, at()))).toBe('envelope kem')
    expect(await rejection(() => open(CONFIG, '03' + wire.slice(4), w, at()))).toBe(
      'envelope version'
    )
  })

  it('rejects a tampered header: ids, one-use key or nonce', async () => {
    expect(await rejection(() => open(CONFIG, flip(wire, 0), w, at()))).toBe('envelope version')
    expect(await rejection(() => open(CONFIG, flip(wire, 1), w, at()))).toBe('envelope kem')
    for (let byte = 2; byte < HEADER_SIZE; byte += 7) {
      expect(await rejection(() => open(CONFIG, flip(wire, byte), w, at()))).toBe('authentication')
    }
  })

  it('rejects short, long, non-hex and uppercase envelopes', async () => {
    const bad = [
      wire.slice(0, -2),
      wire + '00',
      wire.slice(0, -1) + 'g',
      wire.slice(0, -1),
      wire.toUpperCase(),
      '02',
      '',
    ]
    for (const b of bad) expect(await rejection(() => open(CONFIG, b, w, at()))).toBe('length')
    expect(() => envelopeParts(fromHex(wire.slice(0, 2 * HEADER_SIZE)))).toThrow('length')
  })

  it('rejects an unknown role', async () => {
    const role = 'payroll' as Role
    expect(await rejection(() => open(CONFIG, wire, w, at(0, role)))).toBe('role')
  })

  it('refuses to seal to an unregistered viewing key', async () => {
    for (const pub of [null, undefined, '', '00'.repeat(32), 'ab'.repeat(31)]) {
      const target = { ...at(), pub }
      expect(await rejection(() => seal(CONFIG, plan.note, target))).toBe('unregistered')
    }
  })

  it('refuses to seal a note that does not open its commitment', async () => {
    const n = plan.note
    expect(await rejection(() => to({ ...n, value: n.value + 1n }))).toBe('note opening')
    expect(await rejection(() => to({ ...n, token: n.token + 1n }))).toBe('lineage')
    expect(await rejection(() => to({ ...n, id: '00'.repeat(32) }))).toBe('lineage')
    expect(await rejection(() => to({ ...n, origin: n.origin + 1n }))).toBe('lineage')
  })

  it('refuses a deposit envelope that is not a fresh deposit', async () => {
    const changed = { ...plan.note, parent: 1n }
    expect(await rejection(() => to(changed))).toBe('deposit opening')
    expect(await to(changed, 'transfer')).toHaveLength(2 * ENVELOPE_SIZE)
  })

  it('seals a transfer that opens its commitment, keeping the history fields as given', async () => {
    const n = { ...plan.note, id: 'ab'.repeat(32), origin: 5n }
    const target = {
      role: 'transfer' as const,
      slot: 0,
      commitment: commitment(n),
      pub: w.registration.pub,
    }
    expect(await seal(CONFIG, n, target)).toHaveLength(2 * ENVELOPE_SIZE)
    const wrong = { ...target, commitment: target.commitment + 1n }
    expect(await rejection(() => seal(CONFIG, n, wrong))).toBe('note opening')
    expect(await rejection(() => seal(CONFIG, n, { ...target, role: 'deposit' }))).toBe('lineage')
  })

  it('refuses an ASP payload that does not open the deposit', async () => {
    const payload = aspPayload(plan)
    const target = { ...at(0, 'asp'), pub: asp.pub }
    const bad = { ...payload, secret: payload.secret + 1n }
    expect(await rejection(() => seal(CONFIG, bad, target))).toBe('ASP opening')
    expect(await rejection(() => seal(CONFIG, plan.note, target))).toBe('ASP opening')
  })

  it('refuses values that do not fit their fields', async () => {
    const n = plan.note
    expect(await rejection(() => to({ ...n, value: 1n << 128n }))).toBe('integer width')
    expect(await rejection(() => to({ ...n, source: { tx: n.source.tx, index: 2 ** 32 } }))).toBe(
      'integer width'
    )
  })

  it('uses a fresh one-use key and nonce for every envelope', async () => {
    const again = await to()
    expect(again.slice(4, 132)).not.toBe(wire.slice(4, 132))
  })
})

describe('an envelope that lies', () => {
  const cm = () => plan.commitment

  it('does not pass as the approval record of another deposit', async () => {
    const good = aspPayload(plan)
    const next = planDeposit(w, 1_000_000n, 1n).commitment
    const cases: [Note, bigint][] = [
      [{ ...good, secret: good.secret + 1n }, cm()], // not the secret behind the label
      [{ ...good, parent: good.parent + 1n }, cm()], // not the note behind the origin
      [{ ...good, value: good.value + 1n }, cm()],
      [good, next], // true, and about another deposit
    ]
    for (const [payload, commitment] of cases) {
      const sealed = await encrypt(asp.pub, plaintext(payload), commitment, 'asp')
      const target = { role: 'asp', slot: 0, commitment } as const
      expect(await rejection(() => open(CONFIG, sealed, asp, target))).toBe('ASP opening')
    }
    const sealed = await encrypt(asp.pub, plaintext(good), cm(), 'asp')
    const opened = await open(CONFIG, sealed, asp, at(0, 'asp'))
    expect(opened.label).toBe(plan.note.label)
  })

  it('is refused when it is opened, whatever its sender checked', async () => {
    const n = plan.note
    const cases: [Note, string][] = [
      [{ ...n, token: n.token + 1n }, 'lineage'],
      [{ ...n, id: '00'.repeat(32) }, 'lineage'],
      [{ ...n, value: n.value + 1n }, 'note opening'],
      [{ ...n, parent: 1n }, 'deposit opening'],
    ]
    for (const [note, reason] of cases) {
      const sealed = await encrypt(w.registration.pub, plaintext(note), cm())
      expect(await rejection(() => open(CONFIG, sealed, w, at()))).toBe(reason)
    }
  })
})

describe('envelope plaintext', () => {
  it('rejects a field element at the modulus instead of reducing it', async () => {
    const recipientPublicKey = await viewingKem.deserializePublicKey(fromHex(w.registration.pub))
    const info = new TextEncoder().encode('Galeon/v1')
    const sender = await suite.createSenderContext({ recipientPublicKey, info })
    const header = envelopeHeader(new Uint8Array(sender.enc), randomBytes(32))
    const plain = concatBytes(uint(MODULUS, 32), new Uint8Array(200))
    const aad = concatBytes(domain(CONFIG), uint(0, 1), uint(0, 2), uint(plan.commitment), header)
    const crafted = toHex(concatBytes(header, new Uint8Array(await sender.seal(plain, aad))))
    expect(await rejection(() => open(CONFIG, crafted, w, at()))).toBe('noncanonical field')
  })
})

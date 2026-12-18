// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type DepositPlan,
  type Note,
  type Role,
  type WalletKeys,
  ENVELOPE_SIZE,
  MODULUS,
  aspPayload,
  commitment,
  deriveKeys,
  domain,
  open,
  planDeposit,
  seal,
  viewingKem,
} from '../src/index.js'
import { concatBytes, fromHex, randomBytes, toHex, uint } from '../src/bytes.js'
import { suite } from '../src/envelope-suite.js'
import { type Asp, CONFIG, PHRASE, makeAsp } from './fixture.js'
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

beforeAll(async () => {
  w = await deriveKeys(PHRASE, CONFIG)
  asp = await makeAsp()
  plan = planDeposit(w, 1_000_000n, 0n)
  wire = await to()
})

describe('envelope', () => {
  it('has the fixed size and round-trips to the recipient', async () => {
    expect(wire.length).toBe(2 * ENVELOPE_SIZE)
    expect(ENVELOPE_SIZE).toBe(313)
    expect(await open(CONFIG, wire, w, at())).toEqual(plan.note)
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

  it('rejects an unknown version', async () => {
    expect(await rejection(() => open(CONFIG, '02' + wire.slice(2), w, at()))).toBe('version')
  })

  it('rejects short, long, non-hex and uppercase envelopes', async () => {
    const bad = [wire.slice(2), wire + '00', wire.slice(0, -1) + 'g', wire.toUpperCase(), '']
    for (const b of bad) expect(await rejection(() => open(CONFIG, b, w, at()))).toBe('length')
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
    expect(again.slice(2, 130)).not.toBe(wire.slice(2, 130))
  })
})

describe('envelope plaintext', () => {
  it('rejects a field element at the modulus instead of reducing it', async () => {
    const recipientPublicKey = await viewingKem.deserializePublicKey(fromHex(w.registration.pub))
    const info = new TextEncoder().encode('Galeon/v1')
    const sender = await suite.createSenderContext({ recipientPublicKey, info })
    const header = concatBytes(uint(1, 1), new Uint8Array(sender.enc), randomBytes(32))
    const plain = concatBytes(uint(MODULUS, 32), new Uint8Array(200))
    const aad = concatBytes(domain(CONFIG), uint(0, 1), uint(0, 2), uint(plan.commitment), header)
    const crafted = toHex(concatBytes(header, new Uint8Array(await sender.seal(plain, aad))))
    expect(await rejection(() => open(CONFIG, crafted, w, at()))).toBe('noncanonical field')
  })
})

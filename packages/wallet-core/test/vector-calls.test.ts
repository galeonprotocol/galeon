// SPDX-License-Identifier: GPL-3.0-or-later
// The calls that a vault contract also runs, against this package and a small vault double.
import { bls12_381 } from '@noble/curves/bls12-381.js'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { type CircuitName, MODULUS, checkHeader, commitment } from '../src/index.js'
import { fromHex, toBigInt } from '../src/bytes.js'
import {
  type Call,
  type Refusal,
  type Terms,
  type TreeName,
  bare,
  byName,
  contextOf,
  nonceOf,
  notes,
  read,
  requestOf,
  signals,
  trees,
  walletNote,
} from './vector-calls.js'
import { VectorVault, decodeProof, proofs, readPoints, verify } from './vector-vault.js'

const refusals = read<Refusal[]>('refusals')

describe('signals.json', () => {
  it('has the order of the compiled circuits', () => {
    const url = new URL('../../circuits/keys/manifest.json', import.meta.url)
    const { circuits } = JSON.parse(readFileSync(url, 'utf8')) as {
      circuits: Record<CircuitName, { signals: string[] }>
    }
    for (const [name, { signals: order }] of Object.entries(circuits)) {
      expect(signals.order[name as CircuitName]).toEqual(order)
    }
  })

  it.each(signals.calls)('has the context and signals of the wallet: $name', async (call) => {
    if (call.terms) {
      expect(contextOf(call.circuit, call.terms)).toBe(BigInt(call.context!))
      expect(toBigInt(fromHex(bare(call.hash!))) % MODULUS).toBe(BigInt(call.context!))
      for (const e of call.terms.envelopes ?? [call.terms.envelope]) checkHeader(bare(e))
    }
    if (call.circuit === 'deposit') expect(nonceOf(call.terms!)).toBe(bare(call.hash!))
    const { circuit, publicSignals } = await requestOf(call)
    expect([circuit, publicSignals.map(String)]).toEqual([call.circuit, call.signals])
    if (!call.spends) return
    const names = { state: 'stateRoot', keystore: 'keystoreRoot', approved: 'associationSetRoot' }
    for (const [tree, root] of Object.entries(call.roots!)) {
      expect(call.signals[signals.order[circuit].indexOf(names[tree as TreeName])]).toBe(root)
    }
    expect(Object.keys(call.roots!)).toEqual(Object.keys(call.leaves!))
    const { note } = await walletNote(call.spends)
    expect(call.signals).toContain(byName(notes.notes, call.spends).nullifier)
    if (circuit === 'ragequit') expect(publicSignals[1]).toBe(commitment(note))
  })
})

describe('proofs.json', () => {
  it.each(proofs.proofs)('has a real proof in 512 bytes: $name', ({ name, circuit, ...p }) => {
    const call = byName(signals.calls, name)
    expect(circuit).toBe(call.circuit)
    expect(verify(circuit, p.bytes, call.signals.map(BigInt))).toBe(true)
    const { a, b, c } = decodeProof(p.bytes)
    const [x, y] = [b.x, b.y].map(({ c0, c1 }) => [c0, c1].map(String))
    expect([[a.x, a.y].map(String), [x, y], [c.x, c.y].map(String)]).toEqual([p.a, p.b, p.c])
  })

  it('has a proof for every call', () => {
    expect(proofs.proofs.map((p) => p.name)).toEqual(signals.calls.map((c) => c.name))
  })

  it.each(proofs.altered)('has an altered copy that fails: $name', ({ of, bytes }) => {
    const call = byName(signals.calls, of)
    expect(bytes).toHaveLength(2 + 2 * 512)
    expect(verify(call.circuit, bytes, call.signals.map(BigInt))).toBe(false)
  })

  it('has a copy that only a subgroup check can refuse', () => {
    const { of, bytes } = byName(proofs.altered, 'a outside the subgroup')
    const [moved, valid] = [bytes, byName(proofs.proofs, of).bytes].map(readPoints)
    const added = moved.a.subtract(valid.a)
    // Its order divides the cofactor, so every pairing sends it to one and the equation holds.
    expect(added.is0()).toBe(false)
    expect(added.multiplyUnsafe(bls12_381.G1.Point.CURVE().h).is0()).toBe(true)
    expect(moved.a.isTorsionFree()).toBe(false)
    expect([moved.b.equals(valid.b), moved.c.equals(valid.c)]).toEqual([true, true])
  })

  it('has altered copies that only the pairing can refuse', () => {
    for (const name of ['a negated', 'a and c swapped', 'b replaced']) {
      expect(() => decodeProof(byName(proofs.altered, name).bytes)).not.toThrow()
    }
  })
})

describe('refusals.json', () => {
  const noteMade = (call: Call) => notes.notes.find((n) => n.name === call.makes)?.commitment
  const vaultAfter = (names: readonly string[]) => {
    const v = new VectorVault()
    for (const name of names) expect(v.send(byName(signals.calls, name))).toBeNull()
    return v
  }

  it.each(signals.calls.filter((c) => c.after))('$name is accepted', (call: Call) => {
    expect(vaultAfter(call.after!).send(call)).toBeNull()
    // The block time of a call that makes a note is in its state leaf.
    const leaf = trees.state.entries.find((e) => e.commitment === noteMade(call))
    if (call.makes) expect(leaf!.time).toBe(call.time)
  })

  it.each(refusals)('refused: $name', (r) => {
    const call = byName(signals.calls, r.call)
    expect(vaultAfter(r.after).send(call, r)).toBe(r.reason)
    if (r.reason === 'deadline') expect(r.time).toBe(call.terms!.deadline)
    if (r.reason === 'noncanonical') {
      const added = r.signals!.map((x, i) => BigInt(x) - BigInt(call.signals[i]))
      expect(added.filter((x) => x !== 0n)).toEqual([MODULUS])
    }
    if (!r.terms) return
    const terms = { ...call.terms, ...r.terms } as Terms
    expect(contextOf(call.circuit, terms)).toBe(BigInt(r.context!))
    expect(toBigInt(fromHex(bare(r.hash!))) % MODULUS).toBe(BigInt(r.context!))
    expect(r.context).not.toBe(call.context)
  })

  it('has valid proofs behind the refusals for notes, roots and terms', () => {
    const valid = refusals.filter((r) => ['note', 'root', 'terms'].includes(r.reason))
    expect(valid).toHaveLength(9)
    for (const { call } of valid) {
      const { circuit, signals: list } = byName(signals.calls, call)
      expect(verify(circuit, byName(proofs.proofs, call).bytes, list.map(BigInt))).toBe(true)
    }
  })

  it('covers every reason and every altered proof', () => {
    const reasons = new Set(refusals.map((r) => r.reason))
    expect([...reasons].sort()).toEqual([
      'context',
      'deadline',
      'noncanonical',
      'note',
      'proof',
      'root',
      'spent',
      'terms',
    ])
    const used = refusals.flatMap((r) => r.proof ?? [])
    expect(used).toEqual(expect.arrayContaining(proofs.altered.map((p) => p.name)))
  })
})

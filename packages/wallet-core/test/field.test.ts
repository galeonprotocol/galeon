// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { poseidon1 } from 'poseidon-bls12381'
import { FIELD_BYTES, H, MODULUS, NOTE_TAG, field } from '../src/index.js'
import { rejection } from './helpers.js'

describe('field', () => {
  it('uses the BLS12-381 scalar field', () => {
    expect(MODULUS).toBe(
      52435875175126190479447740508185965837690552500527637822603658699938581184513n
    )
    expect(FIELD_BYTES).toBe(32)
  })

  it('matches the Poseidon test value', () => {
    expect(H(1n, 2n)).toBe(
      28821147804331559602169231704816259064962739503761913593647409715501647586810n
    )
  })

  it('derives the note tag from the ASCII bytes of privacy_pools_note', () => {
    const asInteger = BigInt('0x' + Buffer.from('privacy_pools_note', 'ascii').toString('hex'))
    expect(NOTE_TAG).toBe(poseidon1([asInteger]))
  })

  it('accepts the largest element and rejects the modulus and above without reducing', async () => {
    expect(field(MODULUS - 1n)).toBe(MODULUS - 1n)
    expect(await rejection(() => field(MODULUS))).toBe('noncanonical field')
    expect(await rejection(() => field(MODULUS + 1n))).toBe('noncanonical field')
    expect(await rejection(() => field(-1n))).toBe('noncanonical field')
    expect(await rejection(() => H(MODULUS, 1n))).toBe('noncanonical field')
  })

  it('hashes one to four inputs only', async () => {
    expect(await rejection(() => H())).toBe('hash arity')
    expect(await rejection(() => H(1n, 2n, 3n, 4n, 5n))).toBe('hash arity')
  })
})

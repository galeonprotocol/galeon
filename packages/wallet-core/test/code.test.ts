// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decodeCode, encodeCode } from '../src/index.js'
import { rejection } from './helpers.js'

/** Made by vectors/code.py, which shares no code with this package. */
interface Vectors {
  readonly codes: readonly { chain: number; owner: string; code: string }[]
  readonly refused: readonly { why: string; reason: string; code: string }[]
}
const file = new URL('./vectors/code.json', import.meta.url)
const { codes, refused } = JSON.parse(readFileSync(file, 'utf8')) as Vectors

const CHAINS = [8453n, 84532n, 31337n]
const TEST = 84532n
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))
const owners = fc.bigInt({ min: 1n, max: (1n << 160n) - 1n })
const chains = fc.constantFrom(...CHAINS)

const swapAt = (text: string, at: number, by: string) => text.slice(0, at) + by + text.slice(at + 1)

describe('a code', () => {
  for (const { chain, owner, code } of codes) {
    it(`is ${code.slice(0, 16)}… for ${owner.slice(0, 8)}… on ${chain}`, () => {
      expect(encodeCode(BigInt(owner), BigInt(chain))).toBe(code)
      expect(decodeCode(code, BigInt(chain))).toBe(BigInt(owner))
      expect(decodeCode(code.toUpperCase(), BigInt(chain))).toBe(BigInt(owner))
    })
  }

  for (const { why, reason, code } of refused) {
    it(`is refused: ${why}`, async () => {
      expect(await rejection(() => decodeCode(code, TEST))).toBe(reason)
    })
  }

  it('is only for its own network', () => {
    fc.assert(
      fc.property(owners, chains, chains, (owner, from, to) => {
        const code = encodeCode(owner, from)
        if (from === to) expect(decodeCode(code, to)).toBe(owner)
        else expect(() => decodeCode(code, to)).toThrow('code network')
      })
    )
  })

  it('is never an address that an ordinary wallet takes', () => {
    fc.assert(
      fc.property(owners, chains, (owner, chain) => {
        const code = encodeCode(owner, chain)
        // Neither an address, nor hex without its start, nor a name with a dot.
        expect(code).toMatch(/^galeon(test|local)?1p[a-z0-9]{38}$/)
        expect(code).not.toMatch(/^(0x)?[0-9a-f]+$/i)
      })
    )
  })

  it('needs an address and a network it knows', async () => {
    expect(await rejection(() => encodeCode(0n, TEST))).toBe('code address')
    for (const owner of [1n << 160n, -1n]) {
      expect(() => encodeCode(owner, TEST)).toThrow()
    }
    for (const chain of [0n, 1n, 5000n]) {
      expect(await rejection(() => encodeCode(1n, chain))).toBe('code chain')
      expect(await rejection(() => decodeCode(codes[0].code, chain))).toBe('code chain')
    }
  })
})

describe('a mistake in a code', () => {
  it('is found wherever one character is another one', () => {
    for (const { chain, code } of codes) {
      for (const written of [code, code.toUpperCase()]) {
        for (let at = 0; at < written.length; at++) {
          for (const by of ASCII) {
            if (by === written[at]) continue
            const wrong = swapAt(written, at, by)
            expect(() => decodeCode(wrong, BigInt(chain)), wrong).toThrow(/^code/)
          }
        }
      }
    }
    // Some 30,000 codes, which takes a busy computer longer than the usual limit.
  }, 30_000)

  it('is found when a character is missing, repeated, added or changes place', () => {
    const at = fc.nat({ max: 60 })
    fc.assert(
      fc.property(owners, chains, at, fc.constantFrom(...ASCII), (owner, chain, n, by) => {
        const code = encodeCode(owner, chain)
        const i = n % code.length
        const moved = code.slice(0, i) + (code[i + 1] ?? '') + code[i] + code.slice(i + 2)
        const wrong = [
          code.slice(0, i) + code.slice(i + 1),
          code.slice(0, i) + code[i] + code.slice(i),
          code.slice(0, i) + by + code.slice(i),
          ...(moved === code ? [] : [moved]),
        ]
        for (const text of wrong) expect(() => decodeCode(text, chain), text).toThrow(/^code/)
      }),
      { numRuns: 1000 }
    )
  })

  it('is found in up to four characters at once', () => {
    const swaps = fc.uniqueArray(fc.tuple(fc.nat({ max: 60 }), fc.constantFrom(...ASCII)), {
      ...{ minLength: 1, maxLength: 4, selector: ([at]: [number, string]) => at },
    })
    fc.assert(
      fc.property(owners, chains, swaps, (owner, chain, all) => {
        const code = encodeCode(owner, chain)
        const wrong = all.reduce((text, [at, by]) => swapAt(text, at % code.length, by), code)
        fc.pre(wrong !== code)
        expect(() => decodeCode(wrong, chain), wrong).toThrow(/^code/)
      }),
      { numRuns: 2000 }
    )
  })

  it('is found in mixed case, and in letters that only look right', async () => {
    const { code } = codes[2]
    const cases = [
      code[0].toUpperCase() + code.slice(1),
      code.slice(0, 20) + code.slice(20).toUpperCase(),
      // In lowercase this one is an ordinary k.
      code.toUpperCase().replace(/K/, '\u212a'),
      code.replace(/a/, '\u0430'),
      ...['', ' ', '1', 'galeon', 'galeon1', `${code} `, ` ${code}`, `${code}\n`, code + code],
      ...['0x' + '12'.repeat(20), '12'.repeat(20)],
    ]
    for (const text of cases) {
      expect(text).not.toBe(code)
      expect(await rejection(() => decodeCode(text, 8453n)), text).toBe('code')
    }
  })

  it('is found in anything that is not text', async () => {
    for (const x of [undefined, null, 5, {}, [codes[0].code]]) {
      expect(await rejection(() => decodeCode(x as unknown as string, 8453n))).toBe('code')
    }
  })
})

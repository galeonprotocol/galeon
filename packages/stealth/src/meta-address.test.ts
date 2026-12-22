/**
 * Meta-addresses name their network: each one is accepted only on its own.
 */

import { describe, expect, it } from 'vitest'
import type { SupportedChainId } from './chains'
import { generateErc5564StealthAddress } from './erc5564'
import { formatStealthMetaAddress, parseStealthMetaAddress } from './meta-address'
import { deriveStealthKeysFromSeed } from './seed-keys'
import { bytesToHex } from './utils'

const keys = deriveStealthKeysFromSeed(new Uint8Array(64).fill(7))
const body = `${bytesToHex(keys.spendingPublicKey)}${bytesToHex(keys.viewingPublicKey)}`
const format = (chainId: SupportedChainId) =>
  formatStealthMetaAddress(keys.spendingPublicKey, keys.viewingPublicKey, chainId)

describe.each([
  [8453, 'st:base:', 84532],
  [84532, 'st:basesep:', 8453],
] as const)('meta-address on chain ID %i', (chainId, prefix, otherChainId) => {
  it('formats with its own prefix', () => {
    expect(format(chainId)).toBe(`${prefix}0x${body}`)
  })

  it('parses its own address', () => {
    expect(parseStealthMetaAddress(format(chainId), chainId)).toEqual({
      spendingPublicKey: keys.spendingPublicKey,
      viewingPublicKey: keys.viewingPublicKey,
    })
  })

  it("refuses the other network's address, to parse or to pay", () => {
    const message = `must start with "${prefix}0x" on chain ID ${chainId}`
    const other = format(otherChainId)
    expect(() => parseStealthMetaAddress(other, chainId)).toThrow(message)
    expect(() => generateErc5564StealthAddress(other, chainId)).toThrow(message)
  })

  it('refuses malformed input', () => {
    const parse = (hex: string) =>
      parseStealthMetaAddress(`${prefix}${hex}` as ReturnType<typeof format>, chainId)
    expect(() => parse(body)).toThrow('must start with')
    expect(() => parse(`0x0x${body}`)).toThrow('repeated 0x prefix')
    expect(() => parse(`0x${body.slice(2)}`)).toThrow('expected 66 bytes')
  })
})

describe('unsupported networks', () => {
  it.each([1, 10, 42161, 0, Number.NaN, undefined, 'base', '8453', 8453n])(
    'refuses chain ID %s',
    (id) => {
      const chainId = id as SupportedChainId
      const message = 'Unsupported chain ID'
      expect(() => format(chainId)).toThrow(message)
      expect(() => parseStealthMetaAddress(format(8453), chainId)).toThrow(message)
      expect(() => generateErc5564StealthAddress(format(8453), chainId)).toThrow(message)
    }
  )
})

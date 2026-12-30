// SPDX-License-Identifier: GPL-3.0-or-later
// Reads what people type, and writes amounts and addresses the way they are shown.
import { keccak } from '@galeon/wallet-core'
import { ADDRESS_LIMIT } from '../vault/vault.js'

/** USDC has six decimals. */
const UNIT = 1_000_000n

/**
 * An amount with a comma or a point and up to two decimals. Anything else gives `undefined`,
 * and so does `1.000`, because it could mean one or a thousand.
 */
export function parseAmount(text: string): bigint | undefined {
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(text.trim())
  if (!match) return undefined
  return BigInt(match[1]) * UNIT + BigInt((match[2] ?? '').padEnd(6, '0'))
}

/** Every decimal that matters, with a comma: `75`, `12,50`, `0,000001`. */
export function formatAmount(value: bigint): string {
  const decimals = (value % UNIT).toString().padStart(6, '0').replace(/0+$/, '')
  const whole = (value / UNIT).toString()
  return decimals ? `${whole},${decimals.padEnd(2, '0')}` : whole
}

/** ERC-55: the capitals of an address say whether a character was mistyped. */
function hasGoodCapitals(digits: string): boolean {
  const lower = digits.toLowerCase()
  // Many places write addresses in one case, and those carry no check.
  if (digits === lower || digits === digits.toUpperCase()) return true
  const hash = keccak(new TextEncoder().encode(lower))
  return [...lower].every((digit, i) => {
    const high = ((hash[i >> 1] >> (i % 2 ? 0 : 4)) & 15) > 7
    return digits[i] === (high ? digit.toUpperCase() : digit)
  })
}

export function parseAddress(text: string): bigint | undefined {
  const digits = /^0x([0-9a-f]{40})$/i.exec(text.trim())?.[1]
  if (!digits || !hasGoodCapitals(digits)) return undefined
  const address = BigInt(`0x${digits}`)
  return address > 0n ? address : undefined
}

export const formatAddress = (address: bigint): string =>
  '0x' + address.toString(16).padStart(40, '0')

/** An address nobody has used, to try a withdrawal with. Nobody holds its key. */
export function testAddress(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(20))
  return bytes.reduce((x, byte) => (x << 8n) | BigInt(byte), 0n) % ADDRESS_LIMIT
}

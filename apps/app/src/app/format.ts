// SPDX-License-Identifier: GPL-3.0-or-later
// Reads what people type, and writes amounts and addresses the way they are shown.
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

export function parseAddress(text: string): bigint | undefined {
  if (!/^0x[0-9a-f]{40}$/i.test(text.trim())) return undefined
  const address = BigInt(text.trim())
  return address > 0n ? address : undefined
}

export const formatAddress = (address: bigint): string =>
  '0x' + address.toString(16).padStart(40, '0')

/** An address nobody has used, to try a withdrawal with. Nobody holds its key. */
export function testAddress(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(20))
  return bytes.reduce((x, byte) => (x << 8n) | BigInt(byte), 0n) % ADDRESS_LIMIT
}

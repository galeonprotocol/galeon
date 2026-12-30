// SPDX-License-Identifier: GPL-3.0-or-later
// The encoding of the vault double, for Node and for the browser test's page: JSON in hex. It has
// nothing to do with the contract's.
import type { VaultBinding } from '../../src/chain/binding.js'

export const pack = (x: unknown): string => {
  const text = JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `n${v}` : v))
  const bytes = new TextEncoder().encode(text)
  return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
export const unpack = (data: string) => {
  const bytes = Uint8Array.from(data.slice(2).match(/../g) ?? [], (b) => parseInt(b, 16))
  return JSON.parse(new TextDecoder().decode(bytes), (_, v) =>
    typeof v === 'string' && /^n\d+$/.test(v) ? BigInt(v.slice(1)) : v
  )
}

export const jsonBinding: VaultBinding = {
  summary: { encode: () => pack({ name: 'summary' }), decode: unpack },
  owner: { encode: (owner) => pack({ name: 'owner', args: owner }), decode: unpack },
  encodeRegister: (args) => pack({ name: 'register', args }),
  encodeWithdraw: (args) => pack({ name: 'withdraw', args }),
  encodeDeposit: (args) => pack({ name: 'deposit', args }),
  encodeApprovals: (args) => pack({ name: 'approve', args }),
  decodeLog: ({ data }) => unpack(data) ?? undefined,
  reason: unpack,
}

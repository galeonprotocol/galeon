// SPDX-License-Identifier: GPL-3.0-or-later
// The code a person shares to get paid: the owner's address in a form that ordinary wallets refuse,
// because money sent to the address itself doesn't enter the vault.
//
//   <prefix of the network> 1 <format version> <address, 20 bytes> <checksum>
//
// It is bech32m (BIP-350), laid out like a Bitcoin address: the version is one character, and the
// 32 characters of the address leave no spare bits. The checksum covers the prefix, and any mistake
// in up to four characters breaks it.
import { bech32m } from '@scure/base'
import { toBigInt, uint } from './bytes.js'
import { WalletError, check } from './errors.js'

/** One prefix for each network, so a code never works on another one. */
const PREFIXES: ReadonlyMap<bigint, string> = new Map([
  [8453n, 'galeon'],
  [84532n, 'galeontest'],
  [31337n, 'galeonlocal'],
])

/** The only format there is: version 1, an owner's address. */
const CODE_VERSION = 1
const ADDRESS_BYTES = 20
/** The separator, the version, the address and the checksum. */
const AFTER_PREFIX = 1 + 1 + 32 + 6

const prefixOf = (chain: bigint): string => {
  const prefix = PREFIXES.get(chain)
  if (!prefix) throw new WalletError('code chain')
  return prefix
}

/** The code to pay `owner` on the network `chain`, in lowercase. */
export function encodeCode(owner: bigint, chain: bigint): string {
  const prefix = prefixOf(chain)
  check(owner > 0n, 'code address')
  const words = bech32m.toWords(uint(owner, ADDRESS_BYTES))
  return bech32m.encode(prefix, [CODE_VERSION, ...words])
}

/**
 * The owner's address in a code for the network `chain`. All lowercase or all uppercase, as bech32
 * says. It throws `code network` for a good code of another network, `code version` for a format
 * this version doesn't know, and `code` for everything else.
 */
export function decodeCode(text: string, chain: bigint): bigint {
  const wanted = prefixOf(chain)
  // Before anything else, because some letters outside ASCII turn into ASCII ones in lowercase.
  check(typeof text === 'string' && /^([0-9a-z]+|[0-9A-Z]+)$/.test(text), 'code')
  const { prefix, words } = parse(text)
  check([...PREFIXES.values()].includes(prefix), 'code')
  check(prefix === wanted, 'code network')
  const [version, ...address] = words
  check(version === CODE_VERSION, 'code version')
  check(text.length === prefix.length + AFTER_PREFIX, 'code')
  const owner = toBigInt(bech32m.fromWords(address))
  check(owner > 0n, 'code')
  return owner
}

function parse(text: string) {
  try {
    return bech32m.decode(text as `${string}1${string}`)
  } catch {
    throw new WalletError('code')
  }
}

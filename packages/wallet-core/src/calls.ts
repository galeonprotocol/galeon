// SPDX-License-Identifier: GPL-3.0-or-later
// What a proof or a signature binds to, byte for byte as the vault computes it. Every field is one
// 32-byte word, and the words are hashed with Keccak-256.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { concatBytes, fromHex, toBigInt, toHex, uint, utf8ToBytes } from './bytes.js'
import { type VaultConfig, vaultConfig } from './config.js'
import { check } from './errors.js'
import { MODULUS, field } from './field.js'

/** One deployed vault. `configId` is the hash of its released configuration file, in hex. */
export interface VaultIdentity extends VaultConfig {
  readonly configId: string
}

type Word = bigint | Uint8Array

export const keccak = (bytes: Uint8Array): Uint8Array => keccak_256(bytes)

/** First word of every hash, so that no two kinds can be taken for each other. */
const TAGS = {
  deposit: 'Galeon/deposit/1',
  transact: 'Galeon/transact/1',
  deliveries: 'Galeon/deliveries/1',
  spent: 'Galeon/spent/1',
  delivered: 'Galeon/delivered/1',
} as const

/** Keccak-256 over a tag and words. Bytes must already be 32 long. */
export function taggedHash(tag: keyof typeof TAGS, ...words: readonly Word[]): Uint8Array {
  const bytes = words.map((x) => (typeof x === 'bigint' ? uint(x) : x))
  check(
    bytes.every((x) => x.length === 32),
    'word'
  )
  return keccak(concatBytes(keccak(utf8ToBytes(TAGS[tag])), ...bytes))
}

const below = (bits: bigint, x: bigint, reason: string): bigint => {
  check(typeof x === 'bigint' && x >= 0n && x < 1n << bits, reason)
  return x
}
const account = (x: bigint): bigint => below(160n, x, 'account')
const amount = (x: bigint): bigint => below(128n, x, 'amount')

/** 32 bytes in hex, with or without `0x`. */
export function bytes32(text: string): Uint8Array {
  const bytes = fromHex(text.replace(/^0x/, ''))
  check(bytes.length === 32, 'bytes32')
  return bytes
}

/** Chain, vault and configuration: the three words that tie a hash to one vault. */
function vaultWords(v: VaultIdentity): Word[] {
  const c = vaultConfig(v)
  return [c.chain, c.vault, bytes32(v.configId)]
}

/** One hash for every envelope of a call, in order. Nobody can swap one after the proof. */
export const deliveriesHash = (envelopes: readonly string[]): Uint8Array =>
  taggedHash('deliveries', ...envelopes.map((e) => keccak(fromHex(e))))

/** The hash as a proof's public signal. The only value that is reduced and not rejected. */
function contextOf(hash: Uint8Array): bigint {
  const context = toBigInt(hash) % MODULUS
  check(context !== 0n, 'zero context')
  return context
}

export interface DepositTerms {
  /** Account that pays. */
  readonly funder: bigint
  readonly commitment: bigint
  readonly value: bigint
  readonly fee: bigint
  readonly feeRecipient: bigint
  /** Block time from which the call is refused. */
  readonly deadline: bigint
  readonly envelope: string
  readonly aspEnvelope: string
}

/** `nonce` is also the nonce of the token authorization, for deposits someone else submits. */
export function depositContext(
  vault: VaultIdentity,
  t: DepositTerms
): { readonly nonce: string; readonly context: bigint } {
  const hash = taggedHash(
    'deposit',
    ...vaultWords(vault),
    account(t.funder),
    field(t.commitment),
    amount(t.value),
    amount(t.fee),
    account(t.feeRecipient),
    t.deadline,
    deliveriesHash([t.envelope, t.aspEnvelope])
  )
  return { nonce: toHex(hash), context: contextOf(hash) }
}

export interface WithdrawTerms {
  /** Notes spent and notes made. */
  readonly shape: readonly [inputs: number, outputs: number]
  readonly destination: bigint
  /** What leaves the vault, fee included. */
  readonly amountOut: bigint
  readonly fee: bigint
  readonly feeRecipient: bigint
  readonly adapter: bigint
  readonly quoteId: string
  readonly deadline: bigint
  /** One per new note, change included. */
  readonly envelopes: readonly string[]
}

export const shapeWord = ([inputs, outputs]: WithdrawTerms['shape']): bigint =>
  BigInt(256 * inputs + outputs)

export function withdrawContext(vault: VaultIdentity, t: WithdrawTerms): bigint {
  check(t.fee <= t.amountOut, 'fee')
  check(t.envelopes.length === t.shape[1], 'envelope count')
  const hash = taggedHash(
    'transact',
    ...vaultWords(vault),
    shapeWord(t.shape),
    account(t.destination),
    amount(t.amountOut),
    amount(t.fee),
    account(t.feeRecipient),
    account(t.adapter),
    bytes32(t.quoteId),
    t.deadline,
    deliveriesHash(t.envelopes)
  )
  return contextOf(hash)
}

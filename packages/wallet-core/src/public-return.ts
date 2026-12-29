// SPDX-License-Identifier: GPL-3.0-or-later
// A public return: the owner takes a whole note to their own address, in the open. The circuit's
// name for it is `ragequit`. Its proof has no context, so it says nothing about a fee or a time.
import { Transaction, addr } from 'micro-eth-signer'
import { toHex, uint } from './bytes.js'
import type { VaultIdentity } from './calls.js'
import type { CircuitRequest } from './circuits.js'
import { check } from './errors.js'
import { type DeriveOptions, withOwnerKey } from './keys.js'

export interface PublicReturnTerms {
  readonly commitment: bigint
  readonly keystoreRoot: bigint
  /** Who gets the money, and nobody else can. */
  readonly owner: bigint
  readonly value: bigint
  readonly label: bigint
  /** The part of `value` for whoever sends the call. */
  readonly fee: bigint
  readonly feeRecipient: bigint
  /** Block time from which the call is refused. */
  readonly deadline: bigint
}

/** What the vault is told next to the proof of `ragequitInputs`. Without a fee. */
export function publicReturnTerms(
  { circuit, publicSignals }: CircuitRequest,
  deadline: bigint
): { readonly nullifier: bigint; readonly terms: PublicReturnTerms } {
  check(circuit === 'ragequit', 'circuit')
  const [nullifier, commitment, keystoreRoot, owner, value, , label] = publicSignals
  const free = { fee: 0n, feeRecipient: 0n }
  return { nullifier, terms: { commitment, keystoreRoot, owner, value, label, ...free, deadline } }
}

/** What a transaction needs besides its destination, which is always the vault. */
export interface OwnerCall {
  /** Hex with `0x`. */
  readonly data: string
  readonly nonce: bigint
  readonly gasLimit: bigint
  readonly maxFeePerGas: bigint
  readonly maxPriorityFeePerGas: bigint
}

/** A transaction and its hash, both hex with `0x`. */
export interface SignedCall {
  readonly raw: string
  readonly tx: string
}

/**
 * Signs a transaction from the owner's own account, which pays the gas. It can only call the vault,
 * and it can't carry money. The owner key exists only during this call.
 */
export function signOwnerCall(
  phrase: string,
  vault: VaultIdentity,
  call: OwnerCall,
  options: DeriveOptions = {}
): SignedCall {
  const to = addr.addChecksum('0x' + toHex(uint(vault.vault, 20)))
  const unsigned = Transaction.prepare({ ...call, to, value: 0n, chainId: vault.chain })
  const signed = withOwnerKey(phrase, vault, options, (key) => unsigned.signBy(key))
  return { raw: signed.toHex(), tx: '0x' + signed.hash.replace(/^0x/, '') }
}

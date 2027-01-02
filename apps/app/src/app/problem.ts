// SPDX-License-Identifier: GPL-3.0-or-later
// Everything that can go wrong, as a short list the screens have a message for.
import { ProverError } from '@galeon/prover'
import { WalletError } from '@galeon/wallet-core'
import { ConnectionError, NotSent } from '../vault/vault.js'

export type Problem =
  /** Not an amount, or zero. */
  | 'amount'
  | 'address'
  /** The address of this same wallet. */
  | 'own address'
  /** The vault's address. Money sent there couldn't come out again, so the vault refuses it. */
  | 'vault address'
  /** A registered Galeon account. The app can't move an ordinary transfer out of one. */
  | 'account address'
  /** "All" is no longer the amount the form showed. */
  | 'amount changed'
  /** "All" leaves small payments out, and nothing else is approved. */
  | 'only small'
  /** The amount can't be covered without the small payments. */
  | 'needs small'
  /** More than the wallet holds. */
  | 'balance'
  /** Enough money, but part of it isn't approved yet. */
  | 'waiting'
  /** Enough money, but part of it went out in public and isn't confirmed. */
  | 'returning'
  /** No connection, and nothing was sent. */
  | 'offline'
  /** Sent, and nobody knows whether it went through. */
  | 'unknown'
  /** The time to send it ran out, and it never went through. */
  | 'expired'
  /** The vault kept changing while the proof was made. */
  | 'changed'
  /** A circuit file didn't arrive. */
  | 'download'
  /** A circuit file isn't the expected one. */
  | 'file'
  /** The money is no longer in this wallet. */
  | 'spent'
  /** Whoever sends the calls turned this one down. */
  | 'sender'
  /** A public return, and the person's own address has nothing to pay the network with. */
  | 'no gas'
  /** A public return got into a block and failed there, so it cost gas. */
  | 'refused'
  /** The network asks more than the app lets a public return cost. */
  | 'high price'
  /** The wallet couldn't be registered, or nobody knows whether it was. */
  | 'create'
  /** The vault runs code that this app wasn't made for, so nobody new can join. */
  | 'update'
  | 'failed'

const REASONS: Readonly<Record<string, Problem>> = {
  amount: 'amount',
  balance: 'balance',
  destination: 'address',
  'waiting for approval': 'waiting',
  returning: 'returning',
  'only small payments': 'only small',
  'needs small payments': 'needs small',
  spent: 'spent',
  expired: 'expired',
  'old root': 'changed',
  deadline: 'changed',
  'unknown release': 'update',
  'artifact download': 'download',
  'artifact hash': 'file',
}

export function problemOf(err: unknown): Problem {
  if (err instanceof ConnectionError) return err.unanswered ? 'unknown' : 'offline'
  if (err instanceof NotSent) {
    const { code } = err
    return code === 'no gas' || code === 'high price' || code === 'offline' ? code : 'sender'
  }
  if (err instanceof WalletError) return REASONS[err.reason] ?? 'failed'
  if (err instanceof ProverError) return REASONS[err.code] ?? 'failed'
  return 'failed'
}

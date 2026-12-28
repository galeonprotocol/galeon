// SPDX-License-Identifier: GPL-3.0-or-later
import type { Address, Hex } from 'viem'

/** What happened to a call once it was in a block. */
export interface Outcome {
  readonly success: boolean
  readonly transaction: Hex
  /** What it cost, in wei. */
  readonly cost: bigint
}

/** The network refused the call outright, so it can't be paid for. */
export class Rejected extends Error {
  override readonly name = 'Rejected'
}

export interface Signed {
  /** Hash that `outcome` looks up. It is known before anything is sent. */
  readonly id: Hex
  /** The chain's height when it was signed, to find it later without the bundler. */
  readonly since: number
  /** Throws `Rejected` when nothing was sent. Any other error means that it may have been. */
  broadcast(): Promise<void>
}

export interface Quote {
  /** The most gas the call can use, and the most it can cost in wei. */
  readonly gas: bigint
  readonly maxCost: bigint
  /** Asks for the sponsorship, if there is one, and signs. */
  sign(): Promise<Signed>
}

/** Sends calls to the vault from one account. */
export interface Sender {
  /** The account that the vault sees as the caller. */
  readonly address: Address
  /** Whether a call that didn't land in time never will. */
  readonly expires: boolean
  /**
   * How many calls with this channel are already in a block, when the chain keeps that count. The
   * chain then accepts one call for each number, so sending again can't pay twice.
   */
  sequence(channel: Hex): Promise<bigint | undefined>
  quote(data: Hex, channel: Hex, sequence: bigint): Promise<Quote>
  /** Undefined until the call is in a block. */
  outcome(id: Hex): Promise<Outcome | undefined>
  /** The same, proven by the chain itself, for a call that should have landed soon after `since`. */
  recover(id: Hex, since: number): Promise<Outcome | undefined>
  /** Fails if the sender can't work with this chain. */
  check(): Promise<void>
}

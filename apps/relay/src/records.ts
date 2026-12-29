// SPDX-License-Identifier: GPL-3.0-or-later
// What the relay remembers about the calls it sent.
import type { Hex } from 'viem'
import type { Hold } from './limits'

/** A call that reached a block and had no effect. */
export interface Revert {
  readonly id: Hex
  readonly channel: Hex
}

/** What was last sent for one spendable thing. */
export interface SpendRecord {
  readonly id: Hex
  readonly digest: Hex
  readonly reverted: readonly Revert[]
}

export interface Ended {
  readonly success: boolean
  readonly transaction: Hex
  readonly cost: string
  /** The chain itself showed that it had no effect. */
  readonly proven?: boolean
}

/** What is needed to follow one call, whichever instance sent it. */
export interface CallRecord {
  readonly at: number
  readonly since: number
  readonly hold: Hold
  /** Its place in the chain's count. */
  readonly channel: Hex
  readonly sequence: string
  /** The bundler refused it, so it was never sent. */
  readonly refused?: boolean
  /** How it ended, as last seen. A reorg can still change it until `final`. */
  readonly outcome?: Ended
  readonly final?: boolean
}

export interface Attempt {
  /** For each thing that the call spends. */
  readonly reverted: readonly (readonly Revert[])[]
  readonly sequence: bigint
}

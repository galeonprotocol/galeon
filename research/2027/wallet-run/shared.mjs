// SPDX-License-Identifier: GPL-3.0-or-later
// What the devices and the public side both know. No keys and no notes.
import { createHash } from 'node:crypto'
import { MODULUS, canonical } from '../../../packages/wallet-core/dist/index.js'

/** Synthetic vault. `version` selects the keys, so another vault means other keys. */
export const config = { chain: 31337n, vault: 101n, token: 102n, version: 1n }

/**
 * Binds a proof to its operation. A stand-in: the real fields and hash belong to the contract
 * interface, which is not agreed yet.
 */
export const contextOf = (fields) =>
  BigInt('0x' + createHash('sha256').update(canonical(fields)).digest('hex')) % MODULUS

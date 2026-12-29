// SPDX-License-Identifier: GPL-3.0-or-later
// Half of the seeds, because test files run side by side.
import { describe, it } from 'vitest'
import { paidOnce, seeds } from './paid-once.js'

describe('nobody is paid twice or told something else', () => {
  // The longest makes many proofs, and CI is slower than a laptop.
  it.each(seeds(1))('seed %i', paidOnce, 180_000)
})

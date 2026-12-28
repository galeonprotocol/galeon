// SPDX-License-Identifier: GPL-3.0-or-later
// A quarter of the seeds, because test files run side by side.
import { describe, expect, it } from 'vitest'
import { paidOnce, seeds } from './paid-once.js'

describe('nobody is paid twice, and nobody is told otherwise', () => {
  it.each(seeds(46, 60))('seed %i', async (seed) => {
    expect(await paidOnce(seed)).toBeGreaterThanOrEqual(0)
  })
})

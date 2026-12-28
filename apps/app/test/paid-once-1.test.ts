// SPDX-License-Identifier: GPL-3.0-or-later
// Half of the seeds, because test files run side by side.
import { describe, it } from 'vitest'
import { paidOnce, seeds } from './paid-once.js'

describe('nobody is paid twice or told something else', () => {
  it.each(seeds(0))('seed %i', paidOnce)
})

// SPDX-License-Identifier: GPL-3.0-or-later
// Whoever pays writes the envelope, so what it says about the payment's past decides nothing.
import type * as Core from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { USDC, world } from './setup.js'

/** Every note comes out as if its envelope had named an earlier note. */
vi.mock('@galeon/wallet-core', async (load) => {
  const core = await load<typeof Core>()
  const scan: typeof core.scan = async (...args) => {
    const { found, ...rest } = await core.scan(...args)
    return { ...rest, found: found.map((f) => ({ ...f, note: { ...f.note, parent: 5n } })) }
  }
  return { ...core, scan }
})

describe('a small payment that says it is change', () => {
  it('is still a payment, and still small', async () => {
    const { wallet, pay } = await world()
    const ana = await wallet()
    await pay(ana.owner, 2n * USDC)
    await pay(ana.owner, USDC / 2n)
    const view = await ana.view()
    expect(view.payments.map((p) => p.value)).toEqual([2n * USDC, USDC / 2n])
    expect(view.small).toBe(USDC / 2n)
    expect((await ana.plan('all')).map((p) => p.amount)).toEqual([2n * USDC])
  })
})

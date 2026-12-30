// SPDX-License-Identifier: GPL-3.0-or-later
// Withdrawals over a vault that drops, delays and reorders answers, made up from a seed. The
// person does what the screens allow, and taps everything twice. What left the vault must be what the app told them.
import { expect } from 'vitest'
import { App, type Screen } from '../src/app/app.js'
import { formatAddress, formatAmount } from '../src/app/format.js'
import { SHOP, USDC, deviceClock, prover } from './setup.js'
import { type Fate, type Luck, UnrulyVault } from './unruly-vault.js'

/** Mulberry32: small, and the same numbers for the same seed. */
function dice(seed: number) {
  let a = seed >>> 0
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]
  return { chance: (p: number) => next() < p, pick }
}

const FATES: readonly Fate[] = ['lands', 'silent', 'silent', 'late', 'late', 'lost', 'unsent']

function badLuck({ chance, pick }: ReturnType<typeof dice>): Luck {
  return {
    fate: () => pick(FATES),
    behind: () => (chance(0.1) ? 'down' : pick([0, 0, 1, 2, 3])),
    delay: () => pick([1, 2, 3, 5, 8]),
    seconds: () => (chance(0.05) ? 1900 : pick([1, 2, 5, 20])),
    stir: () => chance(0.12),
  }
}

/** Two or three withdrawals with one seed. */
export async function paidOnce(seed: number): Promise<void> {
  deviceClock()
  const roll = dice(seed)
  const { chance, pick } = roll
  const vault = new UnrulyVault({ rootFirst: chance(0.7), oldRoots: pick([0, 1, 4]) })
  const app = new App({ vault, prover }, () => {})
  await app.create()
  for (const value of [30n, 30n, 45n]) await vault.fund(BigInt(app.address!), value * USDC)
  /** The type checker can't see that a call changes the screen. */
  const screen = (): Screen => app.state.screen
  let told = 0n

  const calm = vault.luck
  const reachHome = async () => {
    for (let i = 0; i < 40; i++) {
      await app.home()
      if (app.state.screen.name === 'home' && !app.state.screen.problem) return
    }
    throw new Error('never got home')
  }
  vault.luck = badLuck(roll)
  for (let n = pick([2, 3]); n > 0; n--) {
    await reachHome()
    app.openWithdraw()
    if (screen().name !== 'withdraw') break
    const amount = pick(['all', '30', '30', '20', '50'])
    const form = { amount, destination: formatAddress(SHOP) }
    await Promise.all([app.withdraw(form), app.withdraw(form)])
    for (let tries = 0, at = screen(); at.name === 'stopped'; tries++, at = screen()) {
      // After a while the network behaves, so that every run comes to an end.
      if (tries > 6) vault.luck = calm
      if (at.problem !== 'unknown' && chance(0.6)) {
        told += at.sent // the person gives up, believing only this much went out
        await app.home()
      } else await Promise.all([app.retry(), app.retry(), app.home()])
    }
    const end = screen()
    if (end.name === 'done') {
      told += end.amount
    }
  }
  vault.luck = calm
  await vault.settle()
  expect(formatAmount(vault.paid), `seed ${seed}`).toBe(formatAmount(told))
  await reachHome()
  const left = 105n * USDC - vault.paid
  expect(formatAmount(app.state.wallet.balance), `seed ${seed}`).toBe(formatAmount(left))
}

/** The first eleven went wrong before the app remembered lost answers. */
const SEEDS = [6, 17, 23, 25, 54, 60, 85, 86, 89, 94, 99, 1, 2, 3, 4, 5]

/**
 * Every other seed, for one of two test files that run side by side. A proof takes seconds, so
 * there are few. `PAID_ONCE=101-200` tries others.
 */
export function seeds(half: 0 | 1): number[] {
  const range = /^(\d+)-(\d+)$/.exec(process.env.PAID_ONCE ?? '')
  const [from, to] = range ? [Number(range[1]), Number(range[2])] : [0, -1]
  const asked = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  return (range ? asked : SEEDS).filter((_, i) => i % 2 === half)
}

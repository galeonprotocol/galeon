// SPDX-License-Identifier: GPL-3.0-or-later
// Transactions no wallet makes, but a vault might take. One of them must not stop every wallet.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  type DepositEvent,
  type KeyEvent,
  type Note,
  type TransactEvent,
  type WalletEvent,
  type WalletKeys,
  H,
  MODULUS,
  Trees,
  commitment,
  deriveKeys,
  planOutputs,
  scan,
  summarize,
  transactInputs,
  validateHistory,
  vaultStateOf,
  verifyHistory,
} from '../src/index.js'
import { type Asp, CONFIG, Chain, PHRASE, UNIT, deposit, makeAsp, spend } from './fixture.js'

let chain: Chain
let asp: Asp
let ana: WalletKeys
let luis: WalletKeys
let note: Note

beforeEach(async () => {
  chain = new Chain()
  asp = await makeAsp()
  ana = await deriveKeys(PHRASE, CONFIG)
  luis = await deriveKeys(PHRASE, CONFIG, { index: 1 })
  chain.register(ana)
  chain.register(luis)
  note = await deposit(chain, ana, asp, UNIT, 0n)
})

/** Both checks accept the history, and Ana can still see and spend exactly `UNIT`. */
async function anaCarriesOn() {
  const finalState = vaultStateOf(Trees.of(chain.log), chain.log)
  await expect(verifyHistory(CONFIG, chain.log, { finalState })).resolves.toBeDefined()
  expect(() => validateHistory(CONFIG, chain.log)).not.toThrow()
  expect(summarize(ana, chain.log, (await scan(ana, chain.log)).found).balance).toBe(UNIT)
  await spend(chain, ana, note, [{ owner: ana.owner, value: 1n }])
  expect(() => validateHistory(CONFIG, chain.log)).not.toThrow()
  expect(summarize(ana, chain.log, (await scan(ana, chain.log)).found).balance).toBe(1n)
}

describe('an odd transaction by someone else', () => {
  it('can be a deposit of nothing', async () => {
    chain.rawDeposit(5n, 0n, '02')
    await anaCarriesOn()
  })

  it('can name a token without paying anything out', async () => {
    const his = await deposit(chain, luis, asp, UNIT, 0n)
    await spend(chain, luis, his, [{ owner: luis.owner, value: UNIT }])
    const e = chain.log[chain.log.length - 1] as TransactEvent
    const signals = [...(e.publicSignals as string[])]
    expect(signals.splice(-2, 1, String(CONFIG.token))).toEqual(['0'])
    chain.log[chain.log.length - 1] = { ...e, publicSignals: signals }
    await anaCarriesOn()
  })

  it('can register keys above the field size', async () => {
    const huge = (1n << 256n) - 1n
    const keys = { owner: 7n, auth: huge, nkh: MODULUS, pub: 'ff'.repeat(32) }
    chain.emit<KeyEvent>({ kind: 'key', ...keys })
    // Each number counts as what is left after the field size.
    const { keystore } = Trees.of(chain.log)
    expect(keystore.leaves.at(-1)).toBe(H(7n, 0n, huge % MODULUS))
    await anaCarriesOn()
  })

  it('can replace the keys of an account with others', async () => {
    const { owner, auth } = luis.registration
    chain.emit<KeyEvent>({ kind: 'key', owner, auth, nkh: 5n, pub: 'ab'.repeat(32) })
    await anaCarriesOn()
  })

  it('can repeat a commitment', async () => {
    chain.rawDeposit(5n, 1n, '02')
    chain.rawDeposit(5n, 1n, '02')
    await anaCarriesOn()
  })
})

describe('the same payment made twice', () => {
  it('counts once, because only one of them can be spent', async () => {
    const first = chain.log.find((e) => e.kind === 'deposit') as DepositEvent
    chain.rawDeposit(commitment(note), UNIT, first.envelopes[0])
    const { found, setAside } = await scan(ana, chain.log)
    expect(found).toHaveLength(1)
    expect(setAside).toMatchObject([{ reason: 'repeated note', mine: true }])
    expect(summarize(ana, chain.log, found).balance).toBe(UNIT)
    const [change] = planOutputs(ana, note, [{ owner: ana.owner, value: 0n }])
    expect(() => transactInputs(ana, chain.log, note, change, 9n)).not.toThrow()
  })
})

describe('what stays refused', () => {
  const broken = (e: WalletEvent, change: object) => {
    const log = chain.log.map((x) => (x === e ? ({ ...x, ...change } as WalletEvent) : x))
    return () => validateHistory(CONFIG, log)
  }

  it('a payout whose token is neither the vault token nor none', async () => {
    const his = await deposit(chain, luis, asp, UNIT, 0n)
    for (const value of [UNIT, 0n]) {
      const only = [...chain.log]
      await spend(chain, luis, his, [{ owner: luis.owner, value }])
      const e = chain.log[chain.log.length - 1] as TransactEvent
      const signals = [...(e.publicSignals as string[])]
      signals[signals.length - 2] = value ? '9' : '0'
      expect(broken(e, { publicSignals: signals })).toThrow('public signals')
      chain.log.splice(0, chain.log.length, ...only)
    }
  })

  it('a negative deposit, and leaves that skip or repeat a place', () => {
    const e = chain.log.find((x) => x.kind === 'deposit') as DepositEvent
    expect(broken(e, { value: -1n })).toThrow('deposit intent')
    expect(broken(e, { outputs: [{ ...e.outputs[0], leaf: 1 }] })).toThrow('leaf order')
    const { log } = chain
    chain.rawDeposit(5n, 1n, '02')
    const last = log[log.length - 1] as DepositEvent
    expect(broken(last, { outputs: [{ ...last.outputs[0], leaf: 0 }] })).toThrow('leaf order')
  })
})

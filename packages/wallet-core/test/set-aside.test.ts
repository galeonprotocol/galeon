// SPDX-License-Identifier: GPL-3.0-or-later
// The scan sets aside envelopes it can't use and keeps going.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  type Note,
  type WalletKeys,
  MODULUS,
  NO_SOURCE,
  MemoryEventSource,
  Trees,
  WalletError,
  commitment,
  deriveKeys,
  planDeposit,
  requireSourceProvable,
  restore,
  scan,
  seal,
  snapshot,
  summarize,
  vaultStateOf,
} from '../src/index.js'
import { randomBytes, toHex, uint } from '../src/bytes.js'
import { suite } from '../src/envelope-suite.js'
import { CONFIG, Chain, PHRASE, UNIT, deposit, makeAsp, spend } from './fixture.js'
import { encrypt, plaintext } from './crafted.js'
import { rejection } from './helpers.js'

let w: WalletKeys
let other: WalletKeys

beforeAll(async () => {
  w = await deriveKeys(PHRASE, CONFIG)
  other = await deriveKeys(PHRASE, CONFIG, { index: 1 })
})

const random = (): bigint => BigInt('0x' + toHex(randomBytes(31)))

/** A note that opens a commitment for `w` but whose history fields are false. */
function falseHistory(value: bigint, token = CONFIG.token): Note {
  const label = random()
  return {
    owner: w.owner,
    secret: random(),
    token,
    value,
    label,
    origin: random(),
    id: '00'.repeat(32),
    source: NO_SOURCE,
    parent: 0n,
  }
}

type Unusable = (chain: Chain) => Promise<string | null>

/** Each adds one envelope and returns the reason it should be set aside with, or null. */
const UNUSABLE: Record<string, Unusable> = {
  foreign: async (chain) => {
    const plan = planDeposit(other, 5n, random())
    const pub = other.registration.pub
    const wire = await seal(CONFIG, plan.note, {
      role: 'deposit',
      slot: 0,
      commitment: plan.commitment,
      pub,
    })
    chain.rawDeposit(plan.commitment, 5n, wire)
    return null
  },
  short: async (chain) => {
    chain.rawDeposit(H1(random()), 1n, '0201' + '00'.repeat(10))
    return 'length'
  },
  'not hex': async (chain) => {
    chain.rawDeposit(H1(random()), 1n, 'zz'.repeat(314))
    return 'length'
  },
  'unknown version': async (chain) => {
    const n = falseHistory(3n)
    const cm = commitment(n)
    const wire = await encrypt(w.registration.pub, plaintext(n), cm)
    chain.rawDeposit(cm, 3n, '03' + wire.slice(2))
    return 'envelope version'
  },
  'version 1 layout': async (chain) => {
    const n = falseHistory(3n)
    const cm = commitment(n)
    const wire = await encrypt(w.registration.pub, plaintext(n), cm)
    chain.rawDeposit(cm, 3n, '01' + wire.slice(4))
    return 'envelope version'
  },
  'unknown KEM id': async (chain) => {
    const n = falseHistory(3n)
    const cm = commitment(n)
    const wire = await encrypt(w.registration.pub, plaintext(n), cm)
    chain.rawDeposit(cm, 3n, '02ff' + wire.slice(4))
    return 'envelope kem'
  },
  'reserved hybrid KEM id': async (chain) => {
    const n = falseHistory(3n)
    const cm = commitment(n)
    const wire = await encrypt(w.registration.pub, plaintext(n), cm)
    chain.rawDeposit(cm, 3n, '0202' + wire.slice(4))
    return 'envelope kem'
  },
  'does not open': async (chain) => {
    const n = falseHistory(4n)
    const cm = H1(random())
    chain.rawDeposit(cm, 4n, await encrypt(w.registration.pub, plaintext(n), cm))
    return 'note opening'
  },
  'value at the modulus': async (chain) => {
    const plain = plaintext(falseHistory(5n))
    plain.set(uint(MODULUS, 32), 0)
    const cm = H1(random())
    chain.rawDeposit(cm, 5n, await encrypt(w.registration.pub, plain, cm))
    return 'noncanonical field'
  },
  'other token': async (chain) => {
    const n = falseHistory(6n, CONFIG.token + 1n)
    const cm = commitment(n)
    chain.rawDeposit(cm, 6n, await encrypt(w.registration.pub, plaintext(n), cm))
    return 'token'
  },
}

async function unusableKey(chain: Chain): Promise<null> {
  const n = falseHistory(7n)
  const cm = commitment(n)
  const wire = await encrypt(w.registration.pub, plaintext(n), cm)
  chain.rawDeposit(cm, 7n, wire.slice(0, 4) + '00'.repeat(32) + wire.slice(68))
  return null
}
UNUSABLE['unusable one-use key'] = unusableKey

const H1 = (x: bigint): bigint =>
  commitment({ owner: 1n, secret: x, token: 1n, value: 1n, label: 1n })

/** Good note, then `body`, then another good note. */
async function sandwich(body: (chain: Chain) => Promise<void>) {
  const chain = new Chain()
  const asp = await makeAsp()
  chain.register(w)
  chain.register(other)
  const first = await deposit(chain, w, asp, UNIT, 0n)
  await body(chain)
  const last = await deposit(chain, w, asp, UNIT, 1n)
  return { chain, first, last }
}

describe('envelopes the wallet cannot use', () => {
  for (const [name, add] of Object.entries(UNUSABLE)) {
    it(`${name}: both good notes and the balance survive`, async () => {
      let expected: string | null = null
      const { chain, first, last } = await sandwich(async (c) => {
        expected = await add(c)
      })
      const result = await scan(w, chain.log)
      expect(result.notes).toEqual([first, last])
      expect(result.setAside.map((x) => x.reason)).toEqual(expected ? [expected] : [])
      expect(summarize(w, chain.log, result.found).balance).toBe(2n * UNIT)
      if (expected) expect(result.setAside[0].at).toMatchObject({ height: 5, slot: 0 })
    })
  }

  it('keeps a real note with false history as unverified and counts it', async () => {
    const n = falseHistory(777n)
    const { chain, first, last } = await sandwich(async (c) => {
      c.rawDeposit(
        commitment(n),
        777n,
        await encrypt(w.registration.pub, plaintext(n), commitment(n)),
        n.label
      )
    })
    const { found, setAside } = await scan(w, chain.log)
    expect(setAside).toEqual([])
    expect(found.map((f) => f.note)).toEqual([first, n, last])
    expect(found.map((f) => f.provenance)).toEqual([
      { verified: true },
      { verified: false, reason: 'lineage' },
      { verified: true },
    ])
    expect(summarize(w, chain.log, found).balance).toBe(2n * UNIT + 777n)
  })

  it('restores fully from a log with many envelopes it cannot use', async () => {
    const kinds = Object.values(UNUSABLE)
    const reasons: string[] = []
    const { chain, first, last } = await sandwich(async (c) => {
      for (let i = 0; i < 42; i++) {
        const reason = await kinds[i % kinds.length](c)
        if (reason) reasons.push(reason)
      }
    })
    const log = chain.log
    const src = new MemoryEventSource(log)
    const [wallet] = await restore({
      phrase: PHRASE,
      config: CONFIG,
      primary: src,
      secondary: new MemoryEventSource(structuredClone(log)),
      from: 1,
      to: 10_000,
      checkpoint: snapshot(log),
      finalState: vaultStateOf(Trees.of(log), log),
    })
    expect(wallet.notes).toEqual([first, last])
    expect(wallet.summary.balance).toBe(2n * UNIT)
    expect(wallet.setAside.map((x) => x.reason)).toEqual(reasons)
  })

  it('puts no envelope contents in a set-aside reason', async () => {
    const n = falseHistory(8n)
    const { chain } = await sandwich(async (c) => {
      await UNUSABLE['does not open'](c)
      const cm = H1(random())
      c.rawDeposit(cm, 8n, await encrypt(w.registration.pub, plaintext(n), cm))
    })
    const { setAside } = await scan(w, chain.log)
    const text = JSON.stringify(setAside.map((x) => x.reason))
    for (const secret of [n.secret, n.label, n.origin]) expect(text).not.toContain(String(secret))
    expect(setAside.map((x) => x.reason)).toEqual(['note opening', 'note opening'])
  })
})

describe('unverified notes', () => {
  it('can be spent, keep unverified change and never support a proof of source', async () => {
    const n = falseHistory(1000n)
    const { chain } = await sandwich(async (c) => {
      c.rawDeposit(
        commitment(n),
        1000n,
        await encrypt(w.registration.pub, plaintext(n), commitment(n)),
        n.label
      )
    })
    const [change] = await spend(chain, w, n, [{ owner: w.owner, value: 700n }])
    const { found } = await scan(w, chain.log)
    const row = found.find((f) => f.note.secret === change.secret)
    expect(row?.provenance).toEqual({ verified: false, reason: 'lineage' })
    expect(summarize(w, chain.log, found).balance).toBe(2n * UNIT + 700n)
    for (const f of found.filter((x) => !x.provenance.verified)) {
      expect(await rejection(() => requireSourceProvable(f))).toBe('unverified provenance')
    }
    expect(requireSourceProvable(found[0])).toEqual(found[0].note)
  })

  it('include change that names a note it does not come from, or another source', async () => {
    const cases: [(first: Note, last: Note) => Partial<Note>, string][] = [
      [(_, last) => ({ parent: commitment(last) }), 'parent'],
      [() => ({ parent: 5n }), 'parent'],
      [() => ({ source: { tx: 'ab'.repeat(32), index: 1 } }), 'source'],
    ]
    for (const [lie, reason] of cases) {
      const { chain, first, last } = await sandwich(async () => {})
      chain.log.unshift({
        ...chain.receipt(w.owner, UNIT),
        height: 0,
        tx: 'ab'.repeat(32),
        index: 1,
      })
      const bent = (out: Note[]) => out.map((n) => ({ ...n, ...lie(first, last) }))
      await spend(chain, w, first, [{ owner: w.owner, value: 1n }], undefined, bent)
      const f = (await scan(w, chain.log)).found[2]
      expect(f.provenance).toEqual({ verified: false, reason })
      expect(await rejection(() => requireSourceProvable(f))).toBe('unverified provenance')
    }
  })

  it('keeps change of a verified note verified', async () => {
    const { chain, first } = await sandwich(async () => {})
    const [change] = await spend(chain, w, first, [{ owner: w.owner, value: 1n }])
    const { found } = await scan(w, chain.log)
    expect(found.find((f) => f.note.secret === change.secret)?.provenance).toEqual({
      verified: true,
    })
  })
})

describe('received notes', () => {
  async function received(claimSource: boolean) {
    const chain = new Chain()
    const asp = await makeAsp()
    chain.register(w)
    chain.register(other)
    const r = chain.receipt(700n, UNIT)
    const paid = await deposit(chain, other, asp, UNIT, 0n, r)
    const keepSource = (outs: Note[]) => outs.map((n) => ({ ...n, source: paid.source }))
    const adjust = claimSource ? keepSource : undefined
    const [note] = await spend(
      chain,
      other,
      paid,
      [{ owner: w.owner, value: 600n }],
      undefined,
      adjust
    )
    return { chain, note }
  }

  it('are verified only as far as their origin deposit, and never support a proof of source', async () => {
    const { chain, note } = await received(false)
    const [f] = (await scan(w, chain.log)).found
    expect(f.note).toEqual(note)
    expect(f).toMatchObject({ provenance: { verified: true }, received: true })
    expect(await rejection(() => requireSourceProvable(f))).toBe('received note')
  })

  it('are unverified when they claim a source', async () => {
    const { chain } = await received(true)
    const [f] = (await scan(w, chain.log)).found
    expect(f).toMatchObject({ provenance: { verified: false, reason: 'source' }, received: true })
    expect(summarize(w, chain.log, [f]).balance).toBe(600n)
  })

  it('start at a deposit, whatever its envelope says it comes from', async () => {
    const chain = new Chain()
    chain.register(w)
    const mine = await deposit(chain, w, await makeAsp(), UNIT, 0n)
    // Someone else's deposit that claims to be change of a bigger note, or of no known one.
    for (const parent of [commitment(mine), 5n]) {
      const n = { ...falseHistory(1000n), parent }
      const cm = commitment(n)
      const wire = await encrypt(w.registration.pub, plaintext(n), cm)
      chain.rawDeposit(cm, 1000n, wire, n.label)
      const f = (await scan(w, chain.log)).found.at(-1)
      expect(f).toMatchObject({ received: true, change: false, startValue: 1000n })
    }
  })

  it('pass their first value to change, and to change of change', async () => {
    const { chain, note } = await received(false)
    const [once] = await spend(chain, w, note, [{ owner: w.owner, value: 100n }])
    await spend(chain, w, once, [{ owner: w.owner, value: 10n }])
    const { found } = await scan(w, chain.log)
    expect(found.map((f) => [f.note.value, f.change, f.startValue])).toEqual([
      [600n, false, 600n],
      [100n, true, 600n],
      [10n, true, 600n],
    ])
  })

  it('pass the received flag to change', async () => {
    const { chain, note } = await received(false)
    await spend(chain, w, note, [{ owner: w.owner, value: 100n }])
    const { found } = await scan(w, chain.log)
    expect(found.map((f) => f.received)).toEqual([true, true])
    expect(found[1].provenance).toEqual({ verified: true })
    expect(await rejection(() => requireSourceProvable(found[1]))).toBe('received note')
  })

  it('leave own deposits and their change provable', async () => {
    const { chain, first } = await sandwich(async () => {})
    await spend(chain, w, first, [{ owner: w.owner, value: 1n }])
    const { found } = await scan(w, chain.log)
    // The first and last deposits and the change; an empty scan would pass the checks below
    expect(found).toHaveLength(3)
    expect(found.every((f) => !f.received)).toBe(true)
    for (const f of found) expect(requireSourceProvable(f)).toEqual(f.note)
  })
})

describe('errors not caused by an envelope', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('are thrown instead of reading as an empty wallet', async () => {
    const { chain } = await sandwich(async () => {})
    const failures = [new TypeError('crypto unavailable'), new WalletError('sender round trip')]
    for (const failure of failures) {
      vi.spyOn(suite, 'open').mockRejectedValue(failure)
      await expect(scan(w, chain.log)).rejects.toBe(failure)
      vi.restoreAllMocks()
    }
    expect((await scan(w, chain.log)).notes).toHaveLength(2)
  })

  it('include a viewing key that cannot open anything', async () => {
    const chain = new Chain()
    chain.register(w)
    await deposit(chain, w, await makeAsp(), UNIT, 0n)
    const mixed = { publicKey: w.view.publicKey, privateKey: other.view.privateKey }
    for (const view of [{} as CryptoKeyPair, mixed]) {
      const broken = { config: w.config, owner: w.owner, nk: w.nk, view } as unknown as WalletKeys
      await expect(scan(broken, chain.log)).rejects.toThrow('viewing key')
    }
  })
})

describe('who funded a deposit', () => {
  async function made(funder: bigint, withReceipt: boolean) {
    const chain = new Chain()
    const asp = await makeAsp()
    chain.register(w)
    const r = withReceipt ? chain.receipt(900n, UNIT) : undefined
    const note = await deposit(chain, w, asp, UNIT, 0n, r, funder)
    return { chain, note }
  }

  it("count a deposit the owner address funded as the wallet's own", async () => {
    const { chain } = await made(w.owner, false)
    const [f] = (await scan(w, chain.log)).found
    expect(f).toMatchObject({ provenance: { verified: true }, received: false })
    expect(requireSourceProvable(f)).toEqual(f.note)
  })

  it("count a deposit from a listed account as the wallet's own, with its source", async () => {
    const { chain } = await made(900n, true)
    const [f] = (await scan(w, chain.log, { accounts: [900n] })).found
    expect(f).toMatchObject({ provenance: { verified: true }, received: false })
    expect(requireSourceProvable(f)).toEqual(f.note)
  })

  it('treat a deposit someone else funded as received', async () => {
    const plain = (await scan(w, (await made(77n, false)).chain.log)).found[0]
    expect(plain).toMatchObject({ provenance: { verified: true }, received: true })
    expect(await rejection(() => requireSourceProvable(plain))).toBe('received note')
    const { chain } = await made(900n, true)
    const [claimed] = (await scan(w, chain.log)).found
    expect(claimed).toMatchObject({
      provenance: { verified: false, reason: 'source' },
      received: true,
    })
    expect(summarize(w, chain.log, [claimed]).balance).toBe(UNIT)
  })

  it('pass the received flag to change of a deposit someone else funded', async () => {
    const { chain, note } = await made(77n, false)
    await spend(chain, w, note, [{ owner: w.owner, value: 1n }])
    const { found } = await scan(w, chain.log)
    expect(found.map((f) => f.received)).toEqual([true, true])
    expect(await rejection(() => requireSourceProvable(found[1]))).toBe('received note')
  })
})

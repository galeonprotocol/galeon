// SPDX-License-Identifier: GPL-3.0-or-later
// A public exit spends a note in the open and makes no new one.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type ExitEvent,
  type Note,
  type VaultState,
  type WalletKeys,
  MemoryProgressStore,
  Trees,
  commitment,
  deriveKeys,
  nullifier,
  scan,
  snapshot,
  spentHash,
  summarize,
  validateHistory,
  vaultStateOf,
  verifyHistory,
} from '../src/index.js'
import { CONFIG, Chain, PHRASE, UNIT, deposit, makeAsp, spend } from './fixture.js'
import { rejection } from './helpers.js'

let chain: Chain
let ana: WalletKeys
let luis: WalletKeys
let notes: Note[]
let exits: bigint[]

/** Ana spends one note and exits with another. Luis exits with his only one. */
beforeAll(async () => {
  chain = new Chain()
  const asp = await makeAsp()
  ana = await deriveKeys(PHRASE, CONFIG)
  luis = await deriveKeys(PHRASE, CONFIG, { index: 1 })
  chain.register(ana)
  chain.register(luis)
  notes = []
  for (let i = 0n; i < 3n; i++) notes.push(await deposit(chain, ana, asp, UNIT, i))
  const his = await deposit(chain, luis, asp, UNIT, 0n)
  exits = [nullifier(luis.nk, commitment(his)), nullifier(ana.nk, commitment(notes[1]))]
  chain.emit<ExitEvent>({ kind: 'exit', nullifier: exits[0] })
  await spend(chain, ana, notes[0], [{ owner: ana.owner, value: 0n }])
  chain.emit<ExitEvent>({ kind: 'exit', nullifier: exits[1] })
})

/** The vault's own account, with its spent notes hashed here by hand and in order. */
function vault(): VaultState {
  const spent = [exits[0], nullifier(ana.nk, commitment(notes[0])), exits[1]]
  return { ...vaultStateOf(Trees.of(chain.log), chain.log), nullifiers: spentHash(spent) }
}

describe('a public exit', () => {
  it('leaves every wallet able to read the history', async () => {
    await expect(verifyHistory(CONFIG, chain.log, { finalState: vault() })).resolves.toBeDefined()
    expect(() => validateHistory(CONFIG, chain.log)).not.toThrow()
    expect(snapshot(chain.log).count).toBe(3)
    expect(snapshot(chain.log).running).toBe(vault().nullifiers.running)
  })

  it('takes the note out of the balance of whoever made it, and of nobody else', async () => {
    const { rows, balance } = summarize(ana, chain.log, (await scan(ana, chain.log)).found)
    expect(rows.map((r) => r.spent)).toEqual([true, true, false, false])
    expect(balance).toBe(UNIT)
    expect(summarize(luis, chain.log, (await scan(luis, chain.log)).found).balance).toBe(0n)
  })

  it('spends a note once, also after a restart', async () => {
    const again = [...chain.log]
    const last = again[again.length - 1]
    again.push({ ...last, height: last.height + 1, tx: 'ab'.repeat(32) })
    expect(await rejection(() => validateHistory(CONFIG, again))).toBe('duplicate attribution')
    const progress = new MemoryProgressStore()
    await verifyHistory(CONFIG, chain.log, { finalState: vault(), progress })
    const same = await verifyHistory(CONFIG, chain.log, { finalState: vault(), progress })
    expect(same.resumedFrom).toBe(chain.log.length)
    const resumed = () => verifyHistory(CONFIG, again, { finalState: vault(), progress })
    expect(await rejection(resumed)).toBe('duplicate attribution')
  })

  it('is missed when a source hides it', async () => {
    const hidden = chain.log.slice(0, -1)
    const read = () => verifyHistory(CONFIG, hidden, { finalState: vault() })
    expect(await rejection(read)).toBe('final state')
  })
})

// SPDX-License-Identifier: GPL-3.0-or-later
// What the app tells a person about the past, with real proofs over RPC. All of it comes from the
// vault's events, so the same words give the same list.
import {
  type WalletEvent,
  commitment,
  deriveKeys,
  isSpend,
  scan,
  summarize,
} from '@galeon/wallet-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovalService, Organisation } from '../scripts/lib/organisation.js'
import { App, UNREAD } from '../src/app/app.js'
import { formatAddress } from '../src/app/format.js'
import { Rpc, type Transport } from '../src/chain/rpc.js'
import { ConnectionError } from '../src/vault/vault.js'
import { type Activity, activityOf } from '../src/wallet/activity.js'
import { explorerPage } from '../src/wallet/explorer.js'
import { publicReads } from '../src/wallet/public-reads.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { Withdrawal } from '../src/wallet/withdrawal.js'
import { withAccounts } from './double/accounts.js'
import { chainOver } from './double/chain.js'
import { SimulatedVault } from './double/simulated-vault.js'
import { PAYER, SHOP, USDC, VAULT, prover, verify } from './setup.js'

afterEach(() => void vi.restoreAllMocks())

/** A chain with a payer. `bend` stands between the wallets and the node. */
async function town(bend: (real: Transport) => Transport = (real) => real) {
  let clock = 1_800_000_000
  const vault = new SimulatedVault({ identity: VAULT, verify, now: () => (clock += 60) })
  const chain = chainOver(vault)
  const accounts = withAccounts(chain, VAULT.chain)
  const asked: [string, readonly unknown[]][] = []
  const real: Transport = (method, params) => {
    asked.push([method, params])
    return accounts.transport(method, params)
  }
  const rpc = new Rpc(bend(real), 50)
  const reads = publicReads(rpc, VAULT.token)
  const paying = chain.connect({ sender: chain.as(PAYER) })
  const approvals = await ApprovalService.start(paying, chain.approve, [PAYER])
  const organisation = new Organisation(paying, prover, approvals, PAYER)
  const open = (phrase: string, lists?: () => Promise<readonly bigint[]>) =>
    WalletSession.create(chain.connect({ rpc, ...(lists && { approvals: lists }) }), prover, phrase)
  const person = async () => {
    const phrase = newPhrase()
    const wallet = await open(phrase)
    accounts.fund(wallet.owner)
    return { phrase, wallet }
  }
  const send = async (wallet: WalletSession, amount: bigint | 'all') =>
    (await Withdrawal.plan(wallet, amount, SHOP)).run(() => {})
  const takeBack = async (wallet: WalletSession, value: bigint) => {
    const { nullifier, note } = (await wallet.view()).notes.find((n) => n.note.value === value)!
    await Withdrawal.publicReturn(wallet, { nullifier, amount: note.value }).run(() => {})
  }
  return {
    ...{ vault, chain, accounts, approvals, organisation, reads, rpc, asked },
    ...{ open, person, send, takeBack },
  }
}

const brief = (all: readonly Activity[]) =>
  all.map((a) => [a.kind, a.amount / USDC, a.kind === 'received' ? a.state : undefined])
/** What came in less what went out. */
const total = (all: readonly Activity[]) =>
  all.reduce((sum, { kind, amount }) => (kind === 'received' ? sum + amount : sum - amount), 0n)

describe('the activity', () => {
  it('follows payments, sends in one part and in several, and what went out in the open', async () => {
    const t = await town()
    const { phrase, wallet } = await t.person()
    const view = async () => {
      const { activity, balance } = await wallet.view()
      expect(total(activity)).toBe(balance)
      return activity
    }
    expect(await view()).toEqual([])
    const first = await t.organisation.pay(wallet.owner, 75n * USDC)
    expect(brief(await view())).toEqual([['received', 75n, 'waiting']])
    await t.approvals.review(first)
    expect(brief(await view())).toEqual([['received', 75n, 'ready']])

    await t.send(wallet, 30n * USDC)
    await t.approvals.review(await t.organisation.pay(wallet.owner, 20n * USDC))
    // 45 are left of the first payment, so this takes both.
    await t.send(wallet, 'all')
    expect(t.vault.paidTo(SHOP)).toBe(95n * USDC)
    await t.organisation.pay(wallet.owner, 5n * USDC)
    await t.takeBack(wallet, 5n * USDC)
    await t.organisation.pay(wallet.owner, 8n * USDC)
    const all = await view()
    expect(brief(all)).toEqual([
      ['received', 8n, 'waiting'],
      ['public', 5n, undefined],
      ['received', 5n, 'taken'],
      ...brief(all).slice(3, 5),
      ['received', 20n, 'ready'],
      ['sent', 30n, undefined],
      ['received', 75n, 'ready'],
    ])
    expect(new Set(brief(all).slice(3, 5).map(String))).toEqual(new Set(['sent,45,', 'sent,20,']))

    // Each one names the transaction that the chain has for it, and its time, where it says one.
    const { log } = await t.vault.history()
    for (const one of all) {
      const event = log.find((e) => e.tx === one.tx) as WalletEvent
      expect(event.kind).toBe(
        { received: 'deposit', sent: 'transact_1x1', public: 'exit' }[one.kind]
      )
      expect(one.time).toBe(one.kind === 'public' ? undefined : event.time)
    }
    expect(new Set(all.map((a) => a.id)).size).toBe(all.length)
    expect(all[1]).toMatchObject({ destination: wallet.owner })
    // The history doesn't say where a private send went, so nothing here does.
    for (const one of all.filter((a) => a.kind === 'sent'))
      expect(Object.keys(one).sort()).toEqual(['amount', 'id', 'kind', 'paidOut', 'time', 'tx'])
    expect(all.every((a) => a.kind !== 'sent' || a.paidOut)).toBe(true)

    expect(await wallet.learnTimes(t.reads)).toBe(true)
    expect(await wallet.learnTimes(t.reads)).toBe(false)
    const full = await view()
    expect(full[1].time).toBe(log.find((e) => e.kind === 'exit')!.time)
    // Coming back with the same words.
    const again = await t.open(phrase)
    expect((await again.view()).activity).toEqual(all)
    await again.learnTimes(t.reads)
    expect((await again.view()).activity).toEqual(full)
    const stranger = await t.person()
    expect((await stranger.wallet.view()).activity).toEqual([])
  })

  it('says that a payment was approved once it went out in private, also without the list', async () => {
    const t = await town()
    const { phrase, wallet } = await t.person()
    await t.approvals.review(await t.organisation.pay(wallet.owner, 20n * USDC))
    await t.approvals.review(await t.organisation.pay(wallet.owner, 10n * USDC))
    await t.send(wallet, 20n * USDC)
    const blind = await t.open(phrase, async () => [])
    expect(brief((await blind.view()).activity)).toEqual([
      ['sent', 20n, undefined],
      ['received', 10n, 'waiting'],
      ['received', 20n, 'ready'],
    ])
  })

  it('takes the rest of an approved payment back in the open', async () => {
    const t = await town()
    const { phrase, wallet } = await t.person()
    await t.approvals.review(await t.organisation.pay(wallet.owner, 20n * USDC))
    await t.send(wallet, 12n * USDC)
    await t.takeBack(wallet, 8n * USDC)
    const { activity, balance } = await wallet.view()
    expect(balance).toBe(0n)
    expect(brief(activity)).toEqual([
      ['public', 8n, undefined],
      ['sent', 12n, undefined],
      ['received', 20n, 'ready'],
    ])
    // The wallet's own notes agree: one payment, and what was left over isn't another.
    const keys = await deriveKeys(phrase, VAULT)
    const { found } = await scan(keys, (await t.vault.history()).log)
    expect(found.map((f) => f.change)).toEqual([false, true])
    expect(found.every((f) => commitment(f.note) === f.commitment)).toBe(true)
  })
})

describe('a time that can not be one', () => {
  it('is left out, and the rest stays', async () => {
    const t = await town()
    const { phrase, wallet } = await t.person()
    await t.organisation.pay(wallet.owner, 5n * USDC)
    const { log } = await t.vault.history()
    const keys = await deriveKeys(phrase, VAULT)
    const { found } = await scan(keys, log)
    const timeOf = () => undefined
    for (const time of [0n, 8_640_000_000_001n, 1n << 200n]) {
      const bent = log.map((e) => ({ ...e, time }))
      const source = {
        owner: wallet.owner,
        log: bent,
        found,
        rows: [],
        approved: () => true,
        timeOf,
      }
      const [one] = activityOf(source)
      expect(one).toMatchObject({ kind: 'received', amount: 5n * USDC })
      expect(one).not.toHaveProperty('time')
    }
  })
})

describe('a withdrawal with a fee', () => {
  it('is what left the wallet, and is not said to be all paid out', async () => {
    const t = await town()
    const { phrase, wallet } = await t.person()
    await t.approvals.review(await t.organisation.pay(wallet.owner, 5n * USDC))
    await t.send(wallet, 3n * USDC)
    const keys = await deriveKeys(phrase, VAULT)
    const { log } = await t.vault.history()
    const { found } = await scan(keys, log)
    const { rows } = summarize(keys, log, found)
    const rest = { owner: wallet.owner, found, rows, approved: () => true, timeOf: () => undefined }
    const [sent] = activityOf({ log, ...rest })
    expect(sent).toMatchObject({ kind: 'sent', amount: 3n * USDC, paidOut: true })
    const bent = log.map((e) => (isSpend(e) ? { ...e, amountOut: 2n * USDC } : e))
    expect(activityOf({ log: bent, ...rest })[0]).toEqual({ ...sent, paidOut: false })
  })
})

describe('the times of public returns', () => {
  it('are learned for the others when one block fails', async () => {
    const t = await town()
    const { wallet } = await t.person()
    for (const value of [5n, 6n]) {
      await t.organisation.pay(wallet.owner, value * USDC)
      await t.takeBack(wallet, value * USDC)
    }
    const exits = (await t.vault.history()).log.filter((e) => e.kind === 'exit')
    const real = t.reads.blockTime
    vi.spyOn(t.reads, 'blockTime').mockImplementation(async (block) => {
      if (block.blockHash === exits[0].blockHash) throw new ConnectionError()
      return real(block)
    })
    const times = async () =>
      (await wallet.view()).activity.filter((a) => a.kind === 'public').map((a) => a.time)
    expect(await wallet.learnTimes(t.reads)).toBe(true)
    expect(await times()).toEqual([exits[1].time, undefined])
    vi.restoreAllMocks()
    expect(await wallet.learnTimes(t.reads)).toBe(true)
    expect(await times()).toEqual([exits[1].time, exits[0].time])
  })

  it('are asked for everyone, whoever asks', async () => {
    const t = await town()
    const [ana, luis] = [await t.person(), await t.person()]
    for (const { wallet } of [ana, luis]) {
      await t.organisation.pay(wallet.owner, 5n * USDC)
      await t.takeBack(wallet, 5n * USDC)
    }
    const nobody = await t.person()
    const questions = []
    for (const { wallet } of [ana, luis, nobody]) {
      await wallet.view()
      t.asked.length = 0
      expect(await wallet.learnTimes(t.reads)).toBe(true)
      questions.push(structuredClone(t.asked))
    }
    expect(questions[0]).toHaveLength(2)
    expect(questions[1]).toEqual(questions[0])
    expect(questions[2]).toEqual(questions[0])
  })

  it('are not taken from another block', async () => {
    let bent = false
    const t = await town((real) => async (method, params) => {
      const answer = await real(method, params)
      const block = method === 'eth_getBlockByNumber' && bent
      return block ? { ...(answer as object), hash: '0x' + 'ab'.repeat(32) } : answer
    })
    const { wallet } = await t.person()
    expect(await wallet.learnTimes(t.reads)).toBe(false) // before it read anything
    await t.organisation.pay(wallet.owner, 5n * USDC)
    await t.takeBack(wallet, 5n * USDC)
    bent = true
    await expect(t.reads.blockTime({ height: 1, blockHash: 'ef'.repeat(32) })).rejects.toThrow(
      'no connection'
    )
    expect(await wallet.learnTimes(t.reads)).toBe(false)
    bent = false
    expect((await wallet.view()).activity[0]).not.toHaveProperty('time')
    expect(await wallet.learnTimes(t.reads)).toBe(true)
  })
})

describe('the screen', () => {
  async function opened() {
    let online = true
    const t = await town((real) => async (method, params) => {
      if (!online) throw new ConnectionError()
      return real(method, params)
    })
    const connected = t.chain.connect({ rpc: t.rpc })
    const app = new App({ vault: connected, prover, reads: t.reads }, () => {})
    await app.create()
    const connection = (on: boolean) => void (online = on)
    return { ...t, app, connection, owner: BigInt(app.address!) }
  }

  it('keeps up while it is open, and learns the times of public returns', async () => {
    const { app, organisation, approvals, owner, person, takeBack } = await opened()
    const other = await person()
    await organisation.pay(other.wallet.owner, 5n * USDC)
    await takeBack(other.wallet, 5n * USDC)
    await app.check()
    app.openActivity()
    const tx = await organisation.pay(owner, 5n * USDC)
    await app.check()
    expect(brief(app.state.wallet.activity)).toEqual([['received', 5n, 'waiting']])
    await approvals.review(tx)
    await app.check()
    expect(brief(app.state.wallet.activity)).toEqual([['received', 5n, 'ready']])
    expect(app.state.screen).toMatchObject({ name: 'activity' })
    await app.home()
    expect(app.state).toMatchObject({ screen: { name: 'home' }, outdated: false })
  })

  it('shows the time of the person own public return', async () => {
    const { app, reads, organisation, accounts, owner, vault } = await opened()
    const spy = vi.spyOn(reads, 'blockTime')
    accounts.fund(owner)
    await organisation.pay(owner, 5n * USDC)
    await app.check()
    await app.openReturn()
    const { screen } = app.state
    if (screen.name !== 'return') throw new Error(screen.name)
    await app.returnInPublic(screen.notes[0].nullifier)
    await app.home()
    const exit = (await vault.history()).log.find((e) => e.kind === 'exit')!
    await vi.waitFor(() => expect(app.state.wallet.activity[0].time).toBe(exit.time))
    expect(spy).toHaveBeenCalledTimes(1)
    // The notice about that money doesn't wait for the next look.
    await vi.waitFor(() => expect(app.state.outside).toBe(5n * USDC))
    // Opening the activity asks nothing, so the node can't tell that it is open.
    app.openActivity()
    await app.check()
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('is marked as unread until the vault was read', async () => {
    const { app } = await opened()
    app.openActivity()
    expect(app.state.wallet).toBe(UNREAD)
    await app.check()
    expect(app.state.wallet).not.toBe(UNREAD)
  })

  it('says that it may be old without a connection, on each screen, and recovers', async () => {
    const { app, connection, organisation, owner } = await opened()
    await organisation.pay(owner, 5n * USDC)
    await app.check()
    connection(false)
    app.openActivity()
    await app.check()
    expect(app.state.screen).toEqual({ name: 'activity', problem: 'offline' })
    expect(brief(app.state.wallet.activity)).toEqual([['received', 5n, 'waiting']])
    await app.home()
    expect(app.state.screen).toEqual({ name: 'home', problem: 'offline' })
    app.openReceive()
    expect(app.state.screen).toEqual({ name: 'receive', problem: 'offline' })
    expect(app.code).toMatch(/^galeonlocal1p/)
    connection(true)
    await app.check()
    expect(app.state.screen).toEqual({ name: 'receive', problem: undefined })
  })
})

describe('the page of a transaction', () => {
  const tx = 'ab'.repeat(32)
  it('is on the explorer of its network, or nowhere', async () => {
    expect(explorerPage(84532n, tx)).toBe(`https://sepolia.basescan.org/tx/0x${tx}`)
    expect(explorerPage(8453n, tx)).toBe(`https://basescan.org/tx/0x${tx}`)
    expect(explorerPage(31337n, tx)).toBeUndefined()
    for (const bad of ['', '0x' + tx, tx.slice(1), `${tx}/../..`, 'zz'.repeat(32)])
      expect(explorerPage(84532n, bad)).toBeUndefined()
    const { chain } = await town()
    const app = new App({ vault: chain.connect(), prover }, () => {})
    expect(app.explorerPage(tx)).toBeUndefined()
    expect(app.code).toBeUndefined()
    await app.create()
    expect(app.address).toBe(formatAddress(BigInt(app.address!)))
  })
})

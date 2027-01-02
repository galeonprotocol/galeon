// SPDX-License-Identifier: GPL-3.0-or-later
// A wallet opened again from its words, with real proofs.
import {
  type Language,
  BOUNDS,
  Trees,
  deriveKeys,
  signRegistration,
  vaultStateOf,
} from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { App, type AppState } from '../src/app/app.js'
import { formatAddress } from '../src/app/format.js'
import { Rpc } from '../src/chain/rpc.js'
import { ConnectionError, type Vault } from '../src/vault/vault.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { ApprovalService, Organisation } from '../scripts/lib/organisation.js'
import { withAccounts } from './double/accounts.js'
import { chainOver } from './double/chain.js'
import { SimulatedVault } from './double/simulated-vault.js'
import { PAYER, SHOP, USDC, VAULT, line, prover, refusal, verify, watched, world } from './setup.js'

const plain = (phrase: string) => phrase.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()

/** Registers the keys of another index of the phrase, as some other app could. */
const registerIndex = async (
  vault: SimulatedVault,
  phrase: string,
  options: { index: number; rotation?: number; language: Language }
) => {
  const { owner } = await deriveKeys(phrase, VAULT, options)
  await vault.register(owner, (terms) => signRegistration(phrase, VAULT, terms, options))
  return owner
}

/** A vault that only answers what everyone asks. Anything else would say whose wallet it is. */
const onlyHistory = (vault: Vault) => {
  const asked = vi.fn(() => Promise.reject(new Error('asked about somebody')))
  const far: Vault = {
    identity: vault.identity,
    history: () => vault.history(),
    ...{ viewingKey: asked, ether: asked, register: asked, withdraw: asked, publicReturn: asked },
  }
  return { far, asked }
}

/** A vault behind RPC, with accounts that pay for gas and sign for real. */
const overRpc = () => {
  let clock = 1_800_000_000
  const own = new SimulatedVault({ identity: VAULT, verify, now: () => clock++ })
  const chain = chainOver(own)
  return { own, chain, accounts: withAccounts(chain, VAULT.chain) }
}

describe.each(['spanish', 'english'] as const)('a wallet with %s words', (language) => {
  it('comes back as it was, after withdrawals and a public return', async () => {
    const { vault, organisation, pay } = await world()
    const phrase = newPhrase(language)
    const before = await WalletSession.create(vault, prover, phrase, { language })
    const other = await WalletSession.create(vault, prover, newPhrase())
    await pay(other.owner, 9n * USDC)
    for (const value of [75n * USDC, 20n * USDC, USDC / 2n]) await pay(before.owner, value)
    const [part] = await before.plan(50n * USDC)
    await before.send(await before.prove(part, SHOP)) // 25 come back as change
    await organisation.pay(before.owner, 7n * USDC) // this one isn't approved
    const open = (await before.view()).notes.find((n) => n.note.value === 7n * USDC)!
    const back = { nullifier: open.nullifier, amount: 7n * USDC }
    await before.send(await before.proveReturn(back))
    await organisation.pay(before.owner, 3n * USDC)

    const { far, asked } = onlyHistory(vault)
    const after = await WalletSession.resume(far, prover, phrase, { language })
    expect(after.owner).toBe(before.owner)
    const view = await after.view()
    expect(view).toEqual(await before.view())
    expect(view).toMatchObject({
      ...{ balance: 48n * USDC + USDC / 2n, available: 45n * USDC + USDC / 2n },
      ...{ small: USDC / 2n, returned: [back] },
    })
    expect(view.payments).toHaveLength(5)
    expect(view.notes.filter((n) => n.change).map((n) => n.note.value)).toEqual([25n * USDC])
    expect(asked).not.toHaveBeenCalled()

    // The change is real money, and the one that was spent isn't.
    const again = await WalletSession.resume(vault, prover, phrase, { language })
    const [rest] = await again.plan(25n * USDC)
    await again.send(await again.prove(rest, SHOP))
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
    expect(await refusal(again.prove(part, SHOP))).toBe('spent')
  })
})

describe('the words of', () => {
  it('no wallet here say so, and nothing is registered', async () => {
    const { vault, wallet } = await world()
    await wallet()
    const { far } = onlyHistory(vault)
    const found = WalletSession.resume(far, prover, newPhrase())
    expect(await refusal(found)).toBe('no wallet')
    expect((await vault.history()).log).toHaveLength(1)
  })

  it('a wallet show all of it, also when the next answer is from before', async () => {
    const { vault, pay } = await world()
    const phrase = newPhrase()
    const { owner } = await WalletSession.create(vault, prover, phrase)
    const old = await vault.history()
    await pay(owner, 75n * USDC)
    const session = await WalletSession.resume(vault, prover, phrase)
    vi.spyOn(vault, 'history').mockResolvedValueOnce(old)
    expect(await session.view()).toMatchObject({ balance: 75n * USDC })
  })

  it('a wallet with a withdrawal on its way never pay that money twice', async () => {
    const { vault, pay } = await world()
    const phrase = newPhrase()
    const before = await WalletSession.create(vault, prover, phrase)
    await pay(before.owner, 75n * USDC)
    const [part] = await before.plan('all')
    const late = await before.prove(part, SHOP)
    // The page closes here. The person comes back and withdraws before the first call lands.
    const after = await WalletSession.resume(vault, prover, phrase)
    const [again] = await after.plan('all')
    await after.send(await after.prove(again, SHOP))
    expect(await refusal(vault.withdraw(late.call))).toBe('spent')
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })

  it('a wallet under another index sign for that one', async () => {
    const { own, chain, accounts } = overRpc()
    const phrase = newPhrase()
    const owner = await registerIndex(own, phrase, { index: 2, language: 'spanish' })
    const connected = chain.connect({ rpc: new Rpc(accounts.transport, 50) })
    const session = await WalletSession.resume(connected, prover, phrase)
    expect(session.owner).toBe(owner)
    const paying = chain.connect({ sender: chain.as(PAYER) })
    const approvals = await ApprovalService.start(paying, chain.approve, [PAYER])
    await new Organisation(paying, prover, approvals, PAYER).pay(owner, USDC)
    accounts.fund(owner)
    const [{ nullifier }] = (await session.view()).notes
    await session.send(await session.proveReturn({ nullifier, amount: USDC }))
    expect(accounts.sent).toEqual([owner])
    expect(own.paidTo(owner)).toBe(USDC)
  })

  it('several wallets open none of them', async () => {
    const { vault } = await world()
    const phrase = newPhrase()
    const first = await WalletSession.create(vault, prover, phrase)
    expect((await WalletSession.resume(vault, prover, phrase)).owner).toBe(first.owner)
    await registerIndex(vault, phrase, { index: BOUNDS.owner, language: 'spanish' })
    const both = WalletSession.resume(vault, prover, phrase)
    expect(await refusal(both)).toBe('several wallets')
  })

  it('a wallet with keys this app can not make are not called unknown', async () => {
    const { vault } = await world()
    const phrase = newPhrase()
    await WalletSession.create(vault, prover, phrase)
    const { log, ...rest } = await vault.history()
    const strange = log.map((e) => (e.kind === 'key' ? { ...e, auth: 5n } : e))
    const state = vaultStateOf(Trees.of(strange), strange)
    const spy = vi.spyOn(vault, 'history').mockResolvedValue({ ...rest, log: strange, state })
    expect(await refusal(WalletSession.resume(vault, prover, phrase))).toBe('key digest')
    // A history that doesn't match its own summary isn't believed at all.
    spy.mockResolvedValue({ ...rest, log: strange })
    await expect(WalletSession.resume(vault, prover, phrase)).rejects.toThrow(ConnectionError)
  })
})

/** An app on its first screen, over a connection that a test can cut. */
async function opened() {
  const all = await world()
  const wire = line(all.vault)
  const seen: AppState[] = []
  const prepare = vi.fn(async () => {})
  const services = { vault: wire.vault, prover: watched().prover, prepare }
  const app = new App(services, (state) => seen.push(state))
  const screens = () => seen.map((s) => s.screen.name).filter((x, i, xs) => x !== xs[i - 1])
  return { ...all, app, wire, seen, prepare, screens }
}

describe('coming back in the app', () => {
  it('shows home with everything in it, and never an empty one', async () => {
    const { app, vault, pay, seen, screens, prepare } = await opened()
    const phrase = newPhrase()
    const before = await WalletSession.create(vault, prover, phrase)
    await pay(before.owner, 75n * USDC)
    const [{ nullifier }] = (await before.view()).notes
    await before.send(await before.proveReturn({ nullifier, amount: 75n * USDC }))
    await pay(before.owner, 20n * USDC)

    app.openRestore()
    await Promise.all([app.restore(plain(phrase)), app.restore(plain(phrase))])
    expect(app.address).toBe(formatAddress(before.owner))
    const homes = seen.filter((s) => s.screen.name === 'home')
    for (const { wallet } of homes) expect(wallet).toEqual(await before.view())
    expect(app.state).toMatchObject({ screen: { name: 'home' }, outdated: false })
    expect(prepare).toHaveBeenCalledTimes(1)
    expect((await vault.history()).log.filter((e) => e.kind === 'key')).toHaveLength(1)
    // The old public return isn't news.
    await app.check()
    await app.home()
    expect(screens()).toEqual(['restore', 'home'])
    app.openWithdraw()
    await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
    expect(app.state.screen.name).toBe('done')
    expect(vault.paidTo(SHOP)).toBe(20n * USDC)
  })

  it('says what is wrong with the words before it asks the vault anything', async () => {
    const { app, vault } = await opened()
    const read = vi.spyOn(vault, 'history')
    await app.restore(newPhrase())
    expect(app.state.screen.name).toBe('start')
    app.openRestore()
    const cases = [
      ['', { problem: 'word count', count: 0 }],
      ['zzz', { problem: 'unknown words', unknown: [{ place: 1, word: 'zzz' }] }],
      ['ábaco '.repeat(12), { problem: 'mismatch' }],
    ] as const
    for (const [text, refused] of cases) {
      await app.restore(text)
      expect(app.state.screen).toEqual({ name: 'restore', refusal: refused })
    }
    expect(read).not.toHaveBeenCalled()
  })

  it('tells no wallet, several wallets and no connection apart', async () => {
    const { app, vault, wire } = await opened()
    const phrase = newPhrase()
    const refused = async () => {
      await app.restore(phrase)
      const { screen } = app.state
      return screen.name === 'restore' && screen.refusal?.problem
    }
    app.openRestore()
    expect(await refused()).toBe('no wallet')
    expect(app.address).toBeUndefined()
    wire.offline()
    expect(await refused()).toBe('offline')
    wire.restore()
    await WalletSession.create(vault, prover, phrase)
    await registerIndex(vault, phrase, { index: 1, language: 'spanish' })
    expect(await refused()).toBe('several wallets')
    expect(app.address).toBeUndefined()
  })

  it('does not open a wallet it could not read, and does so on the next try', async () => {
    const { app, vault } = await opened()
    const phrase = newPhrase()
    const { owner } = await WalletSession.create(vault, prover, phrase)
    const read = vault.history.bind(vault)
    let reads = 0
    const spy = vi.spyOn(vault, 'history').mockImplementation(async () => {
      if (++reads === 2) throw new ConnectionError()
      return read()
    })
    app.openRestore()
    await app.restore(phrase)
    expect(app.state.screen).toEqual({ name: 'restore', refusal: { problem: 'offline' } })
    expect(app.address).toBeUndefined()
    // Anything else that goes wrong isn't the person's fault either.
    spy.mockImplementation(async () => (++reads === 4 ? Promise.reject(new Error('x')) : read()))
    await app.restore(phrase)
    expect(app.state.screen).toEqual({ name: 'restore', refusal: { problem: 'failed' } })
    await app.restore(phrase)
    expect(app.address).toBe(formatAddress(owner))
  })

  it('stays where it is while it looks, and can be left before', async () => {
    const { app, vault } = await opened()
    const { promise: answer, resolve } = Promise.withResolvers<void>()
    const read = vault.history.bind(vault)
    vi.spyOn(vault, 'history').mockImplementation(() => answer.then(read))
    app.openRestore()
    const going = app.restore(newPhrase())
    expect(app.state.screen).toEqual({ name: 'restore', looking: true })
    app.start()
    expect(app.state.screen).toEqual({ name: 'restore', looking: true })
    resolve()
    await going
    app.start()
    expect(app.state.screen).toEqual({ name: 'start' })
  })
})

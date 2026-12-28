// SPDX-License-Identifier: GPL-3.0-or-later
// What the recipient app does, without any screen. Screens draw `state` and call these methods,
// so they can be replaced without touching this file.
import type { Prover } from '@galeon/wallet-core'
import { LIMITS, type Limits, withLimits } from '../vault/limits.js'
import type { Vault } from '../vault/vault.js'
import { WalletSession, type WalletView, newPhrase } from '../wallet/wallet-session.js'
import { type Progress, Withdrawal } from '../wallet/withdrawal.js'
import { formatAddress, parseAddress, parseAmount } from './format.js'
import { type Problem, problemOf } from './problem.js'

export type Screen =
  | { readonly name: 'start'; readonly problem?: Problem }
  /** With a `problem`, the balance couldn't be read again and may be old. */
  | { readonly name: 'home'; readonly problem?: Problem }
  /** `available` is what "all" sends. It stays as it was when the person opened the form. */
  | { readonly name: 'withdraw'; readonly problem?: Problem; readonly available: bigint }
  | { readonly name: 'wait'; readonly task: 'create' | Progress }
  /** The withdrawal stopped. `sent` of `amount` went out before that. */
  | {
      readonly name: 'stopped'
      readonly problem: Problem
      readonly sent: bigint
      readonly amount: bigint
    }
  | { readonly name: 'done'; readonly amount: bigint; readonly destination: bigint }

export interface AppState {
  readonly screen: Screen
  readonly wallet: WalletView
  /** The balance is from before something the person did, and hasn't been read again yet. */
  readonly outdated: boolean
  /** A test payment was asked for and isn't approved yet. */
  readonly paying: boolean
  /** Why the last test payment couldn't be followed to the end. */
  readonly paymentProblem?: Problem
}

export interface WithdrawForm {
  readonly amount: 'all' | string
  readonly destination: string
}

/** What the app needs from the outside. */
export interface Services {
  readonly vault: Vault
  readonly prover: Prover
  /**
   * Asks the simulated organisation for a payment. Resolves once it is in the vault, waiting for
   * approval. On a network nobody can: payments come from outside.
   */
  pay?(owner: bigint, value: bigint): Promise<{ readonly approved: Promise<void> }>
}

export const TEST_PAYMENT = 75_000_000n
const EMPTY: WalletView = { balance: 0n, available: 0n, payments: [], setAside: 0 }

export class App {
  readonly #services: Services
  readonly #changed: (state: AppState) => void
  #state: AppState = { screen: { name: 'start' }, wallet: EMPTY, outdated: false, paying: false }
  #session: WalletSession | undefined
  #checking = false
  #asked = 0
  #shown = 0
  /** The first read that is new enough to say the balance is up to date. */
  #newEnough = 0
  #withdrawal: { readonly run: Withdrawal; readonly destination: bigint } | undefined

  constructor(services: Services, changed: (state: AppState) => void, limits: Limits = LIMITS) {
    this.#services = { ...services, vault: withLimits(services.vault, limits) }
    this.#changed = changed
  }

  /** Whether the vault is simulated or on a test network. Every screen says which. */
  get simulated(): boolean {
    return this.#services.pay !== undefined
  }

  /** What someone needs to pay this person. */
  get address(): string | undefined {
    return this.#session && formatAddress(this.#session.owner)
  }

  get state(): AppState {
    return this.#state
  }

  /** True once there is something to lose by closing the page. */
  get open(): boolean {
    return this.#state.screen.name !== 'start'
  }

  /** Makes a wallet. Its phrase isn't kept, because this version can't restore one. */
  async create(): Promise<void> {
    if (this.#state.screen.name !== 'start') return
    this.#show({ name: 'wait', task: 'create' })
    try {
      const { vault, prover } = this.#services
      this.#session = await WalletSession.create(vault, prover, newPhrase())
      this.#show({ name: 'home' })
    } catch (err) {
      const problem = problemOf(err)
      // Nothing is lost: the next try makes another wallet.
      this.#show({ name: 'start', problem: problem === 'offline' ? problem : 'create' })
    }
  }

  /** Asks the simulated organisation for a payment and follows it until it is approved. */
  async receive(): Promise<void> {
    const session = this.#session
    const { pay } = this.#services
    if (!session || !pay || this.#state.paying) return
    this.#set({ paying: true, paymentProblem: undefined })
    try {
      const { approved } = await pay(session.owner, TEST_PAYMENT)
      await this.#refresh(session)
      await approved
      await this.#refresh(session)
      this.#set({ paying: false })
    } catch (err) {
      this.#set({ paying: false, paymentProblem: problemOf(err) })
    }
  }

  /** Goes home, except while something is running or an answer is missing. */
  async home(): Promise<void> {
    const { screen } = this.#state
    if (!this.#session || screen.name === 'wait') return
    if (screen.name === 'stopped' && screen.problem === 'unknown') return
    this.#withdrawal = undefined
    this.#outdate()
    this.#set({ screen: { name: 'home' }, paymentProblem: undefined })
    await this.#refresh(this.#session).catch((err: unknown) => {
      if (this.#state.screen.name === 'home' && this.#state.outdated) {
        this.#show({ name: 'home', problem: problemOf(err) })
      }
    })
  }

  /** Looks for news while the person waits at home. Meant to be called every few seconds. */
  async check(): Promise<void> {
    const session = this.#session
    if (!session || this.#checking || this.#state.screen.name !== 'home') return
    this.#checking = true
    const problem = await this.#refresh(session).then(() => undefined, problemOf)
    this.#checking = false
    const { screen } = this.#state
    if (screen.name === 'home' && screen.problem !== problem) this.#show({ name: 'home', problem })
  }

  openWithdraw(): void {
    const { screen, wallet, outdated } = this.#state
    if (screen.name !== 'home' || screen.problem || outdated || wallet.available === 0n) return
    this.#show({ name: 'withdraw', available: wallet.available })
  }

  async withdraw(form: WithdrawForm): Promise<void> {
    const session = this.#session
    const { screen } = this.#state
    if (!session || screen.name !== 'withdraw') return
    const { available } = screen
    const amount = form.amount === 'all' ? 'all' : parseAmount(form.amount)
    const destination = parseAddress(form.destination)
    if (!amount) return this.#show({ name: 'withdraw', problem: 'amount', available })
    if (!destination) return this.#show({ name: 'withdraw', problem: 'address', available })
    this.#show({ name: 'wait', task: { step: 'prepare', part: 1, parts: 1 } })
    try {
      const run = await Withdrawal.plan(session, amount, destination)
      // "All" is the amount the person saw. If it is another one now, they decide again.
      if (amount === 'all' && run.amount !== available) {
        await this.#refresh(session)
        return this.#show({ name: 'withdraw', problem: 'amount changed', available: run.amount })
      }
      this.#withdrawal = { run, destination }
    } catch (err) {
      return this.#show({ name: 'withdraw', problem: problemOf(err), available })
    }
    await this.#run()
  }

  /** Carries on with a withdrawal that stopped, from where it was. */
  async retry(): Promise<void> {
    if (this.#state.screen.name === 'stopped') await this.#run()
  }

  async #run(): Promise<void> {
    if (!this.#withdrawal || !this.#session) return
    const { run, destination } = this.#withdrawal
    const { amount } = run
    this.#outdate()
    try {
      await run.run((task) => this.#show({ name: 'wait', task }))
    } catch (err) {
      return this.#show({ name: 'stopped', problem: problemOf(err), sent: run.sent, amount })
    }
    this.#withdrawal = undefined
    this.#show({ name: 'done', amount, destination })
    // The money is out. If this fails, going home reads the balance again.
    await this.#refresh(this.#session).catch(() => {})
  }

  /** Two refreshes can overlap, so an older one never replaces what a newer one read. */
  async #refresh(session: WalletSession): Promise<void> {
    const turn = ++this.#asked
    const wallet = await session.view()
    if (turn < this.#shown) return
    this.#shown = turn
    this.#set({ wallet, outdated: this.#state.outdated && turn < this.#newEnough })
  }

  /** From here on, only a read that starts later counts. */
  #outdate(): void {
    this.#newEnough = this.#asked + 1
    this.#set({ outdated: true })
  }

  #show(screen: Screen): void {
    this.#set({ screen })
  }

  #set(change: Partial<AppState>): void {
    this.#state = { ...this.#state, ...change }
    this.#changed(this.#state)
  }
}

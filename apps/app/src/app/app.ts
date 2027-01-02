// SPDX-License-Identifier: GPL-3.0-or-later
// What the recipient app does, without any screen. Screens draw `state` and call these methods,
// so they can be replaced without touching this file.
import { type Language, type Prover, encodeCode, readPhrase } from '@galeon/wallet-core'
import { LIMITS, type Limits, withLimits } from '../vault/limits.js'
import { RevertedError, type Vault } from '../vault/vault.js'
import { WalletSession, type WalletView, newPhrase } from '../wallet/wallet-session.js'
import { explorerPage } from '../wallet/explorer.js'
import type { PublicReads } from '../wallet/public-reads.js'
import { SMALL_PAYMENT } from '../wallet/settings.js'
import { type Progress, Withdrawal } from '../wallet/withdrawal.js'
import { choose } from '../wallet/choose.js'
import { type Clue, clues, isAccount, othersBehind, roundAmount } from '../wallet/privacy.js'
import { formatAddress, parseAddress, parseAmount } from './format.js'
import { type Problem, problemOf } from './problem.js'
import {
  type RestoreScreen,
  type WordsScreen,
  askedPlaces,
  refusalOf,
  wrongPlaces,
} from './words.js'

/** What "all" sends, and the small payments the person can add to it. */
export interface Offer {
  readonly all: bigint
  readonly small: bigint
}

/** `check` asks the vault what became of a withdrawal whose answer was lost. */
export type Task = Omit<Progress, 'step'> & { readonly step: Progress['step'] | 'check' }

export type Screen =
  | { readonly name: 'start'; readonly problem?: Problem }
  | WordsScreen
  | RestoreScreen
  /** With a `problem`, the vault couldn't be read again, and what these three show may be old. */
  | { readonly name: 'home'; readonly problem?: Problem }
  | { readonly name: 'receive'; readonly problem?: Problem }
  | { readonly name: 'activity'; readonly problem?: Problem }
  /** What the person sees stays as it was when they opened the form. */
  | ({ readonly name: 'withdraw'; readonly problem?: Problem } & Offer)
  /** The payments that can be taken back in the open, for the person to choose one. */
  | {
      readonly name: 'return'
      readonly notes: WalletView['notes']
      /** The person's address is known to have some ETH. */
      readonly funded?: boolean
    }
  | { readonly name: 'wait'; readonly task: 'create' | Task }
  /** The withdrawal stopped. `sent` of `amount` went out before that. */
  | {
      readonly name: 'stopped'
      readonly problem: Problem
      readonly sent: bigint
      readonly amount: bigint
      /** It was a public return. */
      readonly inPublic: boolean
      /** A public return that went out before may still land. */
      readonly mayLand?: boolean
      /** The app couldn't look again whether the chain still has what was sent. */
      readonly unchecked?: boolean
      /** The service that sends the calls reached its limit for the day. */
      readonly limited?: boolean
    }
  | {
      readonly name: 'done'
      readonly amount: bigint
      readonly destination: bigint
      readonly inPublic: boolean
    }

export interface AppState {
  readonly screen: Screen
  readonly wallet: WalletView
  /** The balance is from before something the person did, and hasn't been read again yet. */
  readonly outdated: boolean
  /** Money at the person's own address, which isn't in the balance. Missing until it is known. */
  readonly outside?: bigint
}

export interface WithdrawForm {
  readonly amount: 'all' | string
  /** Lets the withdrawal use the small payments too. */
  readonly small?: boolean
  readonly destination: string
}

/** What a send will look like, by the balance on the screen and the history already read. */
export interface Preview {
  /** How many transfers it takes. */
  readonly transfers: number
  /** The most other payments that could be behind it, if that is known. */
  readonly others?: number
  /** What ties it to a payment of this person. */
  readonly clues: readonly Clue[]
  /** A round amount that more payments could be behind. */
  readonly round?: bigint
}

/** What the app needs from the outside. */
export interface Services {
  readonly vault: Vault
  readonly prover: Prover
  /** Downloads what a withdrawal needs, so that it doesn't have to wait for it. */
  prepare?(): Promise<void>
  /** Questions to the node about everyone. Without them, the app doesn't say what they answer. */
  readonly reads?: PublicReads
}

/** Problems of a private withdrawal that trying again may not solve. Nothing is on its way. */
const NO_WAY_OUT: ReadonlySet<Problem> = new Set([
  ...(['expired', 'changed', 'download', 'file', 'sender', 'failed'] as const),
])
/** Whether a withdrawal that stopped can give way to a public return. */
export const canReturnInstead = (screen: Screen): boolean =>
  screen.name === 'stopped' && !screen.inPublic && NO_WAY_OUT.has(screen.problem)

/** What a wallet shows before its first read. Nobody knows yet whether it is true. */
export const UNREAD: WalletView = {
  balance: 0n,
  available: 0n,
  small: 0n,
  payments: [],
  setAside: 0,
  notes: [],
  returned: [],
  activity: [],
}

/** Milliseconds between two looks at the money outside the vault. The question names everyone. */
const LOOK_OUTSIDE_EVERY = 300_000

/** Where the person only looks, so the app keeps reading the vault. */
type Looking = Extract<Screen, { name: 'home' | 'receive' | 'activity' }>
const isLooking = (screen: Screen): screen is Looking =>
  ['home', 'receive', 'activity'].includes(screen.name)

const offerOf = ({ available, small }: WalletView): Offer => ({ all: available - small, small })

export class App {
  /** Received payments below this stay out of withdrawals until the person adds them. */
  readonly smallPayment: bigint
  readonly #services: Services
  readonly #changed: (state: AppState) => void
  #state: AppState = { screen: { name: 'start' }, wallet: UNREAD, outdated: false }
  #session: WalletSession | undefined
  #checking = false
  #asked = 0
  #shown = 0
  /** The first read that is new enough to say the balance is up to date. */
  #newEnough = 0
  /** When it last asked about the money outside the vault. */
  #lookedOutside = -Infinity
  /** Public returns in the vault when it did. */
  #returnsThen = 0
  #learning = false
  /** Public returns the person was told about. */
  readonly #told = new Set<bigint>()
  #withdrawal:
    | {
        readonly run: Withdrawal
        readonly destination: bigint
        /** The note of a public return. */
        readonly note?: bigint
      }
    | undefined

  constructor(
    services: Services,
    changed: (state: AppState) => void,
    limits: Limits = LIMITS,
    smallPayment = SMALL_PAYMENT
  ) {
    this.smallPayment = smallPayment
    this.#services = { ...services, vault: withLimits(services.vault, limits) }
    this.#changed = changed
  }

  /** The person's own address. Money sent straight to it doesn't enter the vault. */
  get address(): string | undefined {
    return this.#session && formatAddress(this.#session.owner)
  }

  /** What someone needs to pay this person. */
  get code(): string | undefined {
    const { chain } = this.#services.vault.identity
    return this.#session && encodeCode(this.#session.owner, chain)
  }

  /** Where anyone can look a transaction up, if the network has such a site. */
  explorerPage(tx: string): string | undefined {
    return explorerPage(this.#services.vault.identity.chain, tx)
  }

  get state(): AppState {
    return this.#state
  }

  /** True once closing the page costs the person something, if only writing 12 words again. */
  get open(): boolean {
    return this.#state.screen.name !== 'start'
  }

  /** Makes a wallet whose words nobody saw. For tests: people go through `confirmWords`. */
  async create(): Promise<void> {
    if (this.#state.screen.name !== 'start') return
    await this.#make(newPhrase(), 'spanish', (problem) => ({ name: 'start', problem }))
  }

  /** Makes the words of a new wallet, to write down. Nobody can pay it until they are checked. */
  newWords(language: Language): void {
    if (this.#state.screen.name !== 'start') return
    this.#show({ name: 'words', phrase: newPhrase(language), language })
  }

  /** Hides the words and asks for some of them, at other places each time. */
  askWords(): void {
    const { screen } = this.#state
    if (screen.name !== 'words' || screen.asked || screen.checked) return
    const { name, phrase, language } = screen
    this.#show({ name, phrase, language, asked: askedPlaces(phrase) })
  }

  /** Shows the words again. They have to be checked again after that. */
  showWords(): void {
    const { screen } = this.#state
    if (screen.name !== 'words') return
    const { name, phrase, language } = screen
    this.#show({ name, phrase, language })
  }

  /** Makes the wallet if the answers are the words that were asked for, in the same order. */
  async confirmWords(answers: readonly string[] = []): Promise<void> {
    const { screen } = this.#state
    if (screen.name !== 'words') return
    const { name, phrase, language, asked, checked } = screen
    if (!checked) {
      if (!asked) return
      const wrong = wrongPlaces(phrase, asked, answers)
      if (wrong.length) return this.#show({ name, phrase, language, asked, wrong })
    }
    // The person has these words on paper, and the vault may have the wallet already. So the next
    // try uses the same ones.
    const again = { name, phrase, language, checked: true }
    await this.#make(phrase, language, (problem) => ({ ...again, problem }))
  }

  async #make(
    phrase: string,
    language: Language,
    failed: (problem: Problem) => Screen
  ): Promise<void> {
    this.#show({ name: 'wait', task: 'create' })
    try {
      const { vault, prover } = this.#services
      const { smallPayment } = this
      this.#session = await WalletSession.create(vault, prover, phrase, { language, smallPayment })
      this.#prepare()
      this.#show({ name: 'home' })
    } catch (err) {
      const problem = problemOf(err)
      this.#show(failed(['offline', 'update'].includes(problem) ? problem : 'create'))
    }
  }

  /** Nobody waits for this. If it fails, the withdrawal downloads what is missing. */
  #prepare(): void {
    this.#services.prepare?.().catch(() => {})
  }

  /**
   * Opens the wallet that belongs to the words a person typed. Home shows only once all of it was
   * read, so it never looks empty. Without a wallet it says so, and makes none.
   */
  async restore(text: string): Promise<void> {
    const { screen } = this.#state
    if (screen.name !== 'restore' || screen.looking) return
    const typed = readPhrase(text)
    if ('problem' in typed) return this.#show({ name: 'restore', refusal: typed })
    this.#show({ name: 'restore', looking: true })
    try {
      const { vault, prover } = this.#services
      const { language } = typed
      const { smallPayment } = this
      const options = { language, smallPayment }
      const session = await WalletSession.resume(vault, prover, typed.phrase, options)
      const wallet = await session.view()
      // The person did these before, so they aren't news.
      for (const { nullifier } of wallet.returned) this.#told.add(nullifier)
      this.#session = session
      this.#prepare()
      this.#set({ wallet, outdated: false, screen: { name: 'home' } })
    } catch (err) {
      this.#show({ name: 'restore', refusal: refusalOf(err) })
    }
  }

  /**
   * Goes home, except while something is running or an answer is missing. A public return can wait
   * for its answer there, because the vault takes it once and only this person gets the money.
   */
  async home(): Promise<void> {
    const { screen } = this.#state
    if (!this.#session || screen.name === 'wait') return
    if (screen.name === 'stopped' && screen.problem === 'unknown' && !screen.inPublic) return
    // Nothing happened on these, so the balance is as good as it was.
    if (isLooking(screen) && screen.name !== 'home' && !this.#state.outdated) {
      this.#show({ ...screen, name: 'home' })
      return this.check()
    }
    this.#withdrawal = undefined
    this.#outdate()
    this.#show({ name: 'home' })
    await this.#refresh(this.#session).catch((err: unknown) => {
      if (this.#state.screen.name === 'home' && this.#state.outdated) {
        this.#show({ name: 'home', problem: problemOf(err) })
      }
    })
  }

  /** Looks for news while the person waits or looks around. Meant to be called every few seconds. */
  async check(): Promise<void> {
    const session = this.#session
    if (!session || this.#checking || !isLooking(this.#state.screen)) return
    this.#checking = true
    const problem = await this.#refresh(session).then(() => undefined, problemOf)
    this.#checking = false
    const { screen } = this.#state
    if (isLooking(screen) && screen.problem !== problem) this.#show({ ...screen, problem })
  }

  /** Back to the first screen, while there is no wallet yet. */
  start(): void {
    const { screen } = this.#state
    if (this.#session || screen.name === 'wait') return
    if (screen.name !== 'restore' || !screen.looking) this.#show({ name: 'start' })
  }

  openRestore(): void {
    if (this.#state.screen.name === 'start') this.#show({ name: 'restore' })
  }

  openReceive(): void {
    const { screen } = this.#state
    if (screen.name === 'home') this.#show({ ...screen, name: 'receive' })
  }

  openActivity(): void {
    const { screen } = this.#state
    if (screen.name === 'home') this.#show({ ...screen, name: 'activity' })
  }

  openWithdraw(): void {
    const { screen, wallet, outdated } = this.#state
    if (screen.name !== 'home' || screen.problem || outdated || wallet.available === 0n) return
    this.#show({ name: 'withdraw', ...offerOf(wallet) })
  }

  async withdraw(form: WithdrawForm): Promise<void> {
    const session = this.#session
    const { screen } = this.#state
    if (!session || screen.name !== 'withdraw') return
    const { all, small } = screen
    const amount = form.amount === 'all' ? 'all' : parseAmount(form.amount)
    const refuse = (problem: Problem, offer: Offer = { all, small }) =>
      this.#show({ name: 'withdraw', problem, ...offer })
    const destination = parseAddress(form.destination)
    if (!amount) return refuse('amount')
    const wrong = this.destinationProblem(form.destination)
    if (!destination || wrong) return refuse(wrong ?? 'address')
    this.#show({ name: 'wait', task: { step: 'prepare', part: 1, parts: 1 } })
    try {
      const run = await Withdrawal.plan(session, amount, destination, form.small)
      // "All" is the amount the person saw. If it is another one now, they decide again.
      if (amount === 'all' && run.amount !== (form.small ? all + small : all)) {
        await this.#refresh(session)
        return refuse('amount changed', offerOf(this.#state.wallet))
      }
      // Planning read the vault again, and the address may have registered meanwhile.
      const wrongNow = this.destinationProblem(form.destination)
      if (wrongNow) return refuse(wrongNow)
      this.#withdrawal = { run, destination }
    } catch (err) {
      const problem = problemOf(err)
      if (problem !== 'only small' && problem !== 'needs small') return refuse(problem)
      // The form offers to add them, so it has to know about all of them.
      const failed = await this.#refresh(session).then(() => undefined, problemOf)
      return failed ? refuse(failed) : refuse(problem, offerOf(this.#state.wallet))
    }
    await this.#run()
  }

  /**
   * Offers to take a payment back in the open: from home, one that isn't approved, and after a
   * private withdrawal that can't go on, any of them.
   */
  async openReturn(): Promise<void> {
    const session = this.#session
    const { screen, wallet, outdated } = this.#state
    if (!session) return
    if (screen.name === 'home' && !screen.problem && !outdated) {
      const notes = wallet.notes.filter((n) => !n.approved)
      if (notes.length) await this.#offer(session, notes)
    } else if (canReturnInstead(screen)) {
      // Part of the money may be gone, so it is read again before anything is offered.
      this.#show({ name: 'wait', task: { step: 'check', part: 1, parts: 1 } })
      this.#withdrawal = undefined
      this.#outdate()
      const problem = await this.#refresh(session).then(() => undefined, problemOf)
      if (this.#tell()) return
      const { notes } = this.#state.wallet
      if (problem || !notes.length) this.#show({ name: 'home', problem })
      else await this.#offer(session, notes)
    }
  }

  /** The screen says that ETH is needed until it is known that there is some. */
  async #offer(session: WalletSession, notes: WalletView['notes']): Promise<void> {
    this.#show({ name: 'return', notes })
    const ether = await this.#services.vault.ether(session.owner).catch(() => 0n)
    const { screen } = this.#state
    // Only on the screen it was read for.
    if (ether > 0n && screen.name === 'return' && screen.notes === notes)
      this.#show({ ...screen, funded: true })
  }

  /** Takes one of the payments on the screen to the person's own address, for all to see. */
  async returnInPublic(nullifier: bigint): Promise<void> {
    const session = this.#session
    const { screen } = this.#state
    if (!session || screen.name !== 'return') return
    const chosen = screen.notes.find((n) => n.nullifier === nullifier)
    if (!chosen) return
    this.#show({ name: 'wait', task: { step: 'prepare', part: 1, parts: 1 } })
    const run = Withdrawal.publicReturn(session, { nullifier, amount: chosen.note.value })
    this.#withdrawal = { run, destination: session.owner, note: nullifier }
    await this.#run()
  }

  /** Why money can't go to this address, if it can't. The zero address isn't one either. */
  destinationProblem(text: string): Problem | undefined {
    // Someone's code to get paid. It is an account, and ordinary transfers don't reach its balance.
    if (/^\s*galeon[a-z]*1/i.test(text)) return 'account address'
    const destination = parseAddress(text)
    if (!destination) return 'address'
    // It would tie the withdrawal to the address that people pay.
    if (destination === this.#session?.owner) return 'own address'
    if (destination === this.#services.vault.identity.vault) return 'vault address'
    return isAccount(this.#session?.log ?? [], destination) ? 'account address' : undefined
  }

  /** Whether this wallet already sent money to this address, as far as its history shows. */
  sentTo(destination: bigint): boolean {
    return this.#session?.sentTo(destination) ?? false
  }

  /** What others could work out from a send, before it goes out. It asks nobody anything. */
  preview({ amount, small }: Pick<WithdrawForm, 'amount' | 'small'>): Preview {
    const value = amount === 'all' ? 'all' : parseAmount(amount)
    const { wallet } = this.#state
    const log = this.#session?.log ?? []
    try {
      const split = (x: bigint | 'all') => choose(wallet.notes, x, small).map((p) => p.amount)
      const sent = value ? split(value) : []
      return {
        transfers: sent.length,
        others: othersBehind(log, sent),
        clues: clues(wallet, sent),
        round: roundAmount(log, wallet, sent, split),
      }
    } catch {
      return { transfers: 0, clues: [] } // sending says what is wrong
    }
  }

  /** Carries on with a withdrawal that stopped, from where it was. */
  async retry(): Promise<void> {
    const { screen } = this.#state
    if (screen.name !== 'stopped') return
    // Before anything is awaited: a second tap would run the same withdrawal twice and count what
    // went out twice.
    const step = screen.problem === 'unknown' ? 'check' : 'prepare'
    this.#show({ name: 'wait', task: { step, part: 1, parts: 1 } })
    await this.#run()
  }

  async #run(): Promise<void> {
    if (!this.#withdrawal || !this.#session) return
    const { run, destination, note } = this.#withdrawal
    const inPublic = note !== undefined
    const session = this.#session
    const { amount } = run
    this.#outdate()
    try {
      await run.run((task) => this.#show({ name: 'wait', task }))
    } catch (err) {
      const refused = inPublic && err instanceof RevertedError
      const why = refused ? 'refused' : problemOf(err)
      // No service sends a public return.
      const problem = inPublic && why === 'sender' ? 'failed' : why
      if (inPublic && problem === 'spent') {
        // An earlier send of it may be what spent it.
        await this.#refresh(session).catch(() => {})
        if (this.#tell(note)) return
      }
      const mayLand = inPublic && session.returning(note)
      const { sent, unchecked } = run
      const limited = run.limited && problem === 'unknown'
      const more = {
        ...(mayLand && { mayLand }),
        ...(unchecked && { unchecked }),
        ...(limited && { limited }),
      }
      return this.#show({ name: 'stopped', problem, sent, amount, inPublic, ...more })
    }
    this.#withdrawal = undefined
    if (inPublic) this.#told.add(note)
    // A read from before this moment may still count the money that just left.
    this.#outdate()
    this.#show({ name: 'done', amount, destination, inPublic })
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
    // The chain can drop one, and then it isn't at the person's address any more.
    for (const note of this.#told)
      if (!wallet.returned.some((r) => r.nullifier === note)) this.#told.delete(note)
    if (this.#state.screen.name === 'home') this.#tell()
    void this.#lookOutside(session)
    void this.#learnTimes(session)
  }

  /**
   * Every few minutes, and after a public return of anyone, because it may be this person's. Nobody
   * waits for this. Without an answer, what it said before stands.
   */
  async #lookOutside(session: WalletSession): Promise<void> {
    const { reads } = this.#services
    const now = performance.now()
    const returns = session.publicReturns
    const recent = now - this.#lookedOutside < LOOK_OUTSIDE_EVERY
    if (!reads || (recent && returns === this.#returnsThen)) return
    this.#lookedOutside = now
    this.#returnsThen = returns
    const outside = await session.outside(reads).catch(() => undefined)
    // A later look counts more, also if its answer came first.
    if (outside === undefined || now !== this.#lookedOutside) return
    if (outside !== this.#state.outside) this.#set({ outside })
  }

  /**
   * After every read, on any screen and whoever made the public returns. Asking only when one is
   * this person's, or when they look at it, would tell the node so.
   */
  async #learnTimes(session: WalletSession): Promise<void> {
    const { reads } = this.#services
    if (!reads || this.#learning) return
    this.#learning = true
    const news = await session.learnTimes(reads).catch(() => false)
    this.#learning = false
    // Anywhere else, the next read shows them.
    if (news && isLooking(this.#state.screen)) await this.#refresh(session).catch(() => {})
  }

  /**
   * Shows that a public return arrived whose answer was lost: `note`, or any the person doesn't know
   * about. The app can't move that money any more, so home can't just show it as gone.
   */
  #tell(note?: bigint): boolean {
    const { returned } = this.#state.wallet
    const news = returned.find(
      ({ nullifier }) => !this.#told.has(nullifier) && (note ?? nullifier) === nullifier
    )
    if (!news || !this.#session) return false
    this.#told.add(news.nullifier)
    this.#withdrawal = undefined
    const { amount } = news
    this.#show({ name: 'done', amount, destination: this.#session.owner, inPublic: true })
    return true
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

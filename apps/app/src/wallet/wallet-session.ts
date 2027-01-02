// SPDX-License-Identifier: GPL-3.0-or-later
// One open wallet: what it holds, and the steps of taking money out. Keys live only in this
// object. Nothing of it is stored or logged, so only the phrase opens the wallet again.
import {
  type Language,
  type Note,
  type NoteRow,
  type Prover,
  type WalletEvent,
  type WalletKeys,
  H,
  WalletError,
  commitment,
  deriveKeys,
  isSpend,
  planOutputs,
  proveRequest,
  publicReturnTerms,
  ragequitInputs,
  scan,
  seal,
  signOwnerCall,
  signRegistration,
  spentNullifiers,
  summarize,
  transactInputs,
  verifyHistory,
  withdrawContext,
} from '@galeon/wallet-core'
import { generateMnemonic } from '@scure/bip39'
import { wordlist as english } from '@scure/bip39/wordlists/english.js'
import { wordlist as spanish } from '@scure/bip39/wordlists/spanish.js'
import {
  ConnectionError,
  type Receipt,
  type ReturnCall,
  RevertedError,
  type SignOwnerCall,
  type Vault,
  type VaultHistory,
  type WithdrawCall,
  checkAddress,
  neverSent,
  withdrawTerms,
} from '../vault/vault.js'
import { type Activity, activityOf } from './activity.js'
import { type Amount, type Part, choose, type Choice } from './choose.js'
import { findWallet } from './restore.js'
import { type PublicReads, heldOutside, learnTimes } from './public-reads.js'
import { SMALL_PAYMENT } from './settings.js'

const LISTS = { english, spanish }

/** A new recovery phrase of 12 words. */
export const newPhrase = (language: Language = 'spanish'): string =>
  generateMnemonic(LISTS[language])

/** Seconds a withdrawal has to land. As long as the vault accepts an old state. */
const WITHDRAW_TIME = 1800n

/**
 * Seconds a node can be behind and still be passed over for what the wallet already saw. Beyond it,
 * the new read is taken, so one odd block time can't freeze the wallet.
 */
const MOST_BEHIND = 600n

export interface Payment {
  readonly height: number
  readonly value: bigint
  /** False while the payment waits for approval. It can't be withdrawn yet. */
  readonly approved: boolean
}

export interface WalletView {
  /** Everything the wallet holds, approved or not. */
  readonly balance: bigint
  /** What can be withdrawn now. */
  readonly available: bigint
  /** The part of `available` in small payments, which stay out unless the person adds them. */
  readonly small: bigint
  readonly payments: readonly Payment[]
  /** Payments sealed to this person that the wallet can't use. They aren't in the balance. */
  readonly setAside: number
  /** What a withdrawal can choose from. */
  readonly notes: readonly (Choice & Pick<Held, 'change' | 'returning'>)[]
  /** Public returns of this wallet that the vault shows. The money is at the owner's address. */
  readonly returned: readonly Part[]
  /** What came in and what went out, newest first. */
  readonly activity: readonly Activity[]
}

/** A proved withdrawal, ready to send. It can be sent again without paying twice. */
export interface PreparedWithdrawal {
  readonly call: WithdrawCall
  readonly nullifier: bigint
}

/** A proved public return. Whatever is sent, and however often, it only ever pays the owner once. */
export interface PreparedReturn {
  readonly call: ReturnCall
  readonly nullifier: bigint
}
export type Prepared = PreparedWithdrawal | PreparedReturn

const isReturn = (prepared: Prepared): prepared is PreparedReturn => 'terms' in prepared.call
/** Block time from which it can't land any more. */
export const deadlineOf = ({ call }: Prepared): bigint =>
  'terms' in call ? call.terms.deadline : call.deadline

export interface Held {
  readonly note: Note
  readonly nullifier: bigint
  readonly approved: boolean
  /** A small payment someone sent, or what is left of one. */
  readonly small: boolean
  /** What is left of a payment after a withdrawal. */
  readonly change: boolean
  /** A public return of it went out and isn't in the vault. No private withdrawal may use it. */
  readonly returning: boolean
}

export interface SessionOptions {
  readonly language?: Language
  /** Received payments below this count as small. */
  readonly smallPayment?: bigint
}

export class WalletSession {
  readonly #vault: Vault
  readonly #prover: Prover
  readonly #keys: WalletKeys
  readonly #smallPayment: bigint
  /** Holds the phrase, because the owner key is derived anew for each signature. */
  readonly #sign: SignOwnerCall
  /** Own notes this wallet saw spent, however it happened, and the last history it believed. */
  readonly #confirmed = new Set<bigint>()
  #seen: VaultHistory | undefined
  /** Every note it found in the last history it read. */
  #rows: readonly NoteRow[] = []
  /** Notes with a public return on its way, as far as anyone knows. */
  readonly #returning = new Set<bigint>()
  /** Public returns with their amounts: every one it tried, and those the vault shows. */
  readonly #tried = new Map<bigint, bigint>()
  /** Times the history doesn't have, by block hash. */
  readonly #times = new Map<string, bigint>()

  private constructor(
    vault: Vault,
    prover: Prover,
    keys: WalletKeys,
    phrase: string,
    { language = 'spanish', smallPayment = SMALL_PAYMENT }: SessionOptions
  ) {
    const { index } = keys
    this.#vault = vault
    this.#prover = prover
    this.#keys = keys
    this.#sign = (call) => signOwnerCall(phrase, vault.identity, call, { language, index })
    this.#smallPayment = smallPayment
  }

  /** Opens a new wallet from its phrase and registers its public keys with the vault. */
  static async create(
    vault: Vault,
    prover: Prover,
    phrase: string,
    options: SessionOptions = {}
  ): Promise<WalletSession> {
    const { identity } = vault
    const { language = 'spanish' } = options
    const keys = await deriveKeys(phrase, identity, { language })
    let failed: unknown = new ConnectionError(true)
    try {
      await vault.register(keys.owner, (terms) =>
        signRegistration(phrase, identity, terms, { language })
      )
    } catch (err) {
      failed = err
    }
    // A receipt says that some transaction landed, and an error can hide one that did. Only the
    // vault can say whether these keys are registered.
    const kept = await vault.viewingKey(keys.owner).catch(() => undefined)
    if (kept !== keys.registration.pub) throw failed
    return new WalletSession(vault, prover, keys, phrase, options)
  }

  /**
   * Opens a wallet that the vault already has, from its phrase alone. It registers nothing, and
   * fails as `findWallet` says.
   */
  static async resume(
    vault: Vault,
    prover: Prover,
    phrase: string,
    options: SessionOptions = {}
  ): Promise<WalletSession> {
    const { keys, history } = await findWallet(vault, phrase, options.language ?? 'spanish')
    const session = new WalletSession(vault, prover, keys, phrase, options)
    // The next answer may come from a node that is behind, and would show less money.
    session.#seen = history
    return session
  }

  /** Public address of the wallet's owner. Whoever pays this person needs it. */
  get owner(): bigint {
    return this.#keys.owner
  }

  /** The public history it read last. Looking at it asks nobody anything. */
  get log(): readonly WalletEvent[] {
    return this.#seen?.log ?? []
  }

  /**
   * Whether a private withdrawal of this wallet in that history went to this address. The
   * history kept here leaves the address out, but the change depends on it, and only this wallet
   * can make that change again.
   */
  sentTo(destination: bigint): boolean {
    const own = new Map(this.#rows.map((r) => [r.nullifier, r.note]))
    return this.log.filter(isSpend).some(({ nullifier, amountOut, outputs }) => {
      const input = own.get(nullifier)
      if (!input) return false
      return commitment(this.#change(input, nullifier, amountOut, destination)) === outputs[0].cm
    })
  }

  /**
   * What is left of a note, as a new one. The history kept here names no destination. The change does,
   * so that a withdrawal to one address is never taken for one to another. The envelope carries the
   * secret, so a scan finds it.
   */
  #change(input: Note, nullifier: bigint, amount: bigint, destination: bigint): Note {
    const secret = this.#keys.secret('CHANGE', nullifier, destination)
    const payout = { owner: this.#keys.owner, value: input.value - amount }
    return planOutputs(this.#keys, input, [payout], () => secret)[0]
  }

  async view(): Promise<WalletView> {
    const { log, held, payments, setAside, activity } = await this.#load()
    const out = new Set(log.flatMap((e) => (e.kind === 'exit' ? [e.nullifier] : [])))
    const tried = [...this.#tried].map(([nullifier, amount]) => ({ nullifier, amount }))
    const ready = held.filter((h) => h.approved)
    return {
      balance: sum(held),
      available: sum(ready),
      small: sum(ready.filter((h) => h.small)),
      payments,
      setAside,
      notes: held.map(({ nullifier, approved, small, change, returning, note: { value } }) => ({
        ...{ nullifier, approved, small, change, returning, note: { value } },
      })),
      returned: tried.filter((r) => out.has(r.nullifier)),
      activity,
    }
  }

  /** Public returns in the vault so far, whoever made them. */
  get publicReturns(): number {
    return this.#seen?.log.filter((e) => e.kind === 'exit').length ?? 0
  }

  /**
   * What the owner holds of the token at their own address, outside the vault. `undefined` before
   * the first read of the vault, or if the node can't be asked without naming this person.
   */
  async outside(reads: PublicReads): Promise<bigint | undefined> {
    return this.#seen && heldOutside(reads, this.#seen.log, this.owner)
  }

  /** Looks up times that the vault's history lacks. If it says there are new ones, a view has them. */
  async learnTimes(reads: PublicReads): Promise<boolean> {
    return this.#seen !== undefined && learnTimes(reads, this.#seen.log, this.#times)
  }

  /** The withdrawals it takes to pay out `amount`. Each one spends a single note. */
  async plan(amount: Amount, withSmall = false): Promise<readonly Part[]> {
    return choose((await this.#load()).held, amount, withSmall)
  }

  /**
   * Proves one part to `destination`, against the vault as it is now. Whatever the note holds
   * beyond that stays in the wallet as change. Nothing leaves the device until `send`. `until` is
   * the deadline of an earlier send of the same part that is still open.
   */
  async prove(part: Part, destination: bigint, until?: bigint): Promise<PreparedWithdrawal> {
    if (checkAddress(destination) === this.#vault.identity.vault)
      throw new WalletError('destination')
    const { log, input, time } = await this.#input(part, until)
    const keys = this.#keys
    const change = this.#change(input.note, part.nullifier, part.amount, destination)
    const envelope = await seal(this.#vault.identity, change, {
      role: 'transfer',
      slot: 0,
      commitment: commitment(change),
      pub: keys.registration.pub,
    })
    const call = {
      destination,
      amount: part.amount,
      deadline: until ?? time + WITHDRAW_TIME,
      envelope,
    }
    const context = withdrawContext(this.#vault.identity, withdrawTerms(call))
    const request = transactInputs(keys, log, input.note, change, context)
    const proof = await proveRequest(this.#prover, request)
    return { call: { ...call, proof }, nullifier: part.nullifier }
  }

  /**
   * Proves that the wallet takes a whole note to its owner's own address, in the open. The vault
   * needs no approval for it. A new proof can have a later deadline than one that is still open,
   * because any of them pays the same money to the same person, once.
   */
  async proveReturn(part: Part): Promise<PreparedReturn> {
    const { log, input, time } = await this.#input(part)
    if (part.amount !== input.note.value) throw new WalletError('amount')
    const request = ragequitInputs(this.#keys, log, input.note)
    const { nullifier, terms } = publicReturnTerms(request, time + WITHDRAW_TIME)
    const proof = await proveRequest(this.#prover, request)
    return { call: { nullifier, terms, proof }, nullifier }
  }

  /** The note a part spends, and the history it is in. */
  async #input(part: Part, until?: bigint) {
    const { log, held, time } = await this.#load()
    // The same note every time: proving again with another one could pay twice.
    const input = held.find((h) => h.nullifier === part.nullifier)
    if (!input) {
      // Missing is not the same as spent: the node may be behind the payment itself.
      const gone = spentNullifiers(log).includes(part.nullifier)
      throw gone ? new WalletError('spent') : new ConnectionError()
    }
    // Too late to send again. Only the vault can say what became of it.
    if (until !== undefined && time >= until) throw new WalletError('deadline')
    return { log, input, time }
  }

  /**
   * Sends a prepared withdrawal, unless the vault shows an earlier send already went through.
   * Whatever the answer is, or if none comes, what counts is what the vault shows afterwards.
   * The error is `unanswered` unless it is certain that nothing left. One that is too late isn't
   * handed over.
   */
  async send(prepared: Prepared): Promise<Receipt> {
    const history = await this.#history()
    const earlier = this.#landed(history, prepared)
    if (earlier) return earlier
    if (history.time >= deadlineOf(prepared)) throw new WalletError('deadline')
    let failed: unknown = new ConnectionError(true)
    try {
      if (isReturn(prepared)) await this.#sendReturn(prepared)
      else await this.#vault.withdraw(prepared.call)
    } catch (err) {
      failed = err
    }
    const done = await this.find(prepared).catch(() => undefined)
    if (done) return done
    throw failed
  }

  /** Whether a public return of this note may still land. */
  returning(nullifier: bigint): boolean {
    return this.#returning.has(nullifier)
  }

  async #sendReturn({ call, nullifier }: PreparedReturn): Promise<void> {
    const earlier = this.#returning.has(nullifier)
    this.#returning.add(nullifier)
    this.#tried.set(nullifier, call.terms.value)
    try {
      await this.#vault.publicReturn(call, this.#sign)
    } catch (err) {
      // One that failed in a block took the number of any earlier one, so none can land any more.
      if (err instanceof RevertedError || (!earlier && neverSent(err)))
        this.#returning.delete(nullifier)
      throw err
    }
  }

  /** The withdrawal in the vault, if it went through. */
  async find(prepared: Prepared): Promise<Receipt | undefined> {
    return this.#landed(await this.#history(), prepared)
  }

  /**
   * Which of these the vault still shows, all in one read. The chain can drop a recent block. It
   * fails if the read lacks a withdrawal seen before and is no later: it can't tell a dropped one
   * from a node that is behind.
   */
  async kept(sent: readonly Prepared[]): Promise<ReadonlySet<Prepared>> {
    const history = await this.#history(true)
    return new Set(sent.filter((prepared) => this.#landed(history, prepared)))
  }

  /**
   * What became of a withdrawal whose answer was lost: its receipt, or `open` while it can still
   * land. It no longer can once its time passed (`expired`) or its note went elsewhere (`spent`).
   * Both take a block that can't change, because the person may then pay again. The device's clock
   * has to agree that the time passed, or a node could end a withdrawal by lying about the time.
   */
  async outcome(prepared: Prepared): Promise<Receipt | 'open' | 'expired' | 'spent'> {
    const history = await this.#history()
    const landed = this.#landed(history, prepared)
    if (landed) return landed
    const { height, time } = history.settled
    const settled = history.log.filter((e) => e.height <= height)
    if (spentNullifiers(settled).includes(prepared.nullifier)) return 'spent'
    const gone = spentNullifiers(history.log).includes(prepared.nullifier)
    // Nothing says that the vault looks at the deadline when the owner sends the call. So a return
    // stays open until the vault shows it, and trying again sends it again.
    if (isReturn(prepared)) return 'open'
    const { deadline } = prepared.call
    const late = time >= deadline && BigInt(Math.floor(Date.now() / 1000)) >= deadline
    return late && !gone ? 'expired' : 'open'
  }

  #landed(history: VaultHistory, prepared: Prepared): Receipt | undefined {
    const { nullifier } = prepared
    const e = isReturn(prepared)
      ? history.log.find((x) => x.kind === 'exit' && x.nullifier === nullifier)
      : this.#withdrawn(history, prepared)
    if (!e) return undefined
    this.#confirmed.add(nullifier)
    return { tx: e.tx, height: e.height }
  }

  /** Matches the note it spends and the change it makes, which names the destination too. */
  #withdrawn(history: VaultHistory, { nullifier, call }: PreparedWithdrawal) {
    const e = history.log.filter(isSpend).find((x) => x.nullifier === nullifier)
    const change = call.proof.publicSignals[1]
    return e?.amountOut === call.amount && String(e.outputs[0].cm) === change ? e : undefined
  }

  /**
   * The vault's history, checked. A node can be behind and answer with one from before what this
   * wallet already saw. Then the one it saw counts, or payments would vanish and money that went
   * out would seem to come back. With `anew`, that doesn't do for a withdrawal the read lacks.
   */
  async #history(anew = false): Promise<VaultHistory> {
    const read = await this.#vault.history()
    await verifyHistory(this.#vault.identity, read.log, { finalState: read.state })
    const seen = this.#seen
    const spent = new Set(spentNullifiers(read.log))
    const missing = [...this.#confirmed].filter((nullifier) => !spent.has(nullifier))
    const behind = seen ? seen.asOf - read.asOf : 0n
    const older = missing.length ? behind >= 0n : behind > 0n && behind <= MOST_BEHIND
    if (anew && older && missing.length) throw new ConnectionError(true)
    // An earlier history keeps the times of the read just made.
    if (seen && older) {
      return { ...seen, time: read.time, asOf: read.asOf, settled: read.settled }
    }
    // A later block without it: the chain dropped what spent it, and the money is back.
    for (const nullifier of missing) this.#confirmed.delete(nullifier)
    this.#seen = read
    return read
  }

  async #load() {
    const { log, time } = await this.#history()
    const { found, setAside } = await scan(this.#keys, log)
    const admitted = new Set(log.flatMap((e) => (e.kind === 'admit' ? [e.leaf] : [])))
    const approved = (n: Note): boolean => admitted.has(H(n.label))
    // What an envelope says of a payment's past doesn't count, because whoever pays writes it.
    const received = found.filter((f) => f.received && !f.change && f.note.value > 0n)
    const payments: Payment[] = received.map((f) => ({
      height: f.at.height,
      value: f.note.value,
      approved: approved(f.note),
    }))
    const small = new Set(
      found.filter((f) => f.received && f.startValue < this.#smallPayment).map((f) => f.commitment)
    )
    const change = new Set(found.filter((f) => f.change).map((f) => f.commitment))
    const { rows, spent } = summarize(this.#keys, log, found)
    this.#rows = rows
    for (const nullifier of spent) this.#confirmed.add(nullifier)
    // Only the owner can have sent these, maybe before the wallet was opened again.
    const out = new Set(log.flatMap((e) => (e.kind === 'exit' ? [e.nullifier] : [])))
    for (const { note, nullifier } of rows)
      if (out.has(nullifier)) this.#tried.set(nullifier, note.value)
    const held: Held[] = rows
      .filter((r) => !r.spent && r.note.value > 0n)
      .map(({ note, nullifier, commitment }) => ({
        note,
        nullifier,
        approved: approved(note) && !this.#returning.has(nullifier),
        small: small.has(commitment),
        change: change.has(commitment),
        returning: this.#returning.has(nullifier),
      }))
    const activity = activityOf({
      ...{ owner: this.owner, log, found, rows, approved },
      timeOf: (e) => this.#times.get(e.blockHash),
    })
    const unusable = setAside.filter((x) => x.mine).length
    return { log, held, payments, time, setAside: unusable, activity }
  }
}

const sum = (held: readonly Held[]): bigint => held.reduce((total, h) => total + h.note.value, 0n)

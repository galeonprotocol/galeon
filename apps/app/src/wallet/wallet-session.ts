// SPDX-License-Identifier: GPL-3.0-or-later
// One open wallet: what it holds, and withdrawing from it. Keys live only in this object. Nothing
// is stored or logged, so closing the page ends the wallet until its phrase is entered again.
import {
  type FoundNote,
  type Language,
  type Note,
  type Prover,
  type WalletEvent,
  type WalletKeys,
  H,
  WalletError,
  commitment,
  deriveKeys,
  isSpend,
  noteIds,
  planOutputs,
  proveRequest,
  scan,
  seal,
  summarize,
  transactInputs,
  verifyHistory,
} from '@galeon/wallet-core'
import { generateMnemonic } from '@scure/bip39'
import { wordlist as spanish } from '@scure/bip39/wordlists/spanish.js'
import { type Receipt, type Vault, type WithdrawCall, withdrawContext } from '../vault/vault.js'

/** A new Spanish recovery phrase of 12 words. */
export const newPhrase = (): string => generateMnemonic(spanish)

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
  /** The most one withdrawal can take. Each withdrawal spends a single note. */
  readonly largest: bigint
  readonly payments: readonly Payment[]
}

/** A proved withdrawal, ready to send. It can be sent again without paying twice. */
export interface PreparedWithdrawal {
  readonly call: WithdrawCall
  readonly nullifier: bigint
  readonly change: bigint
}

interface Held {
  readonly note: Note
  readonly approved: boolean
}

export class WalletSession {
  private constructor(
    private readonly vault: Vault,
    private readonly prover: Prover,
    private readonly keys: WalletKeys
  ) {}

  /** Opens a new wallet from its phrase and registers its public keys with the vault. */
  static async create(
    vault: Vault,
    prover: Prover,
    phrase: string,
    language: Language = 'spanish'
  ): Promise<WalletSession> {
    const keys = await deriveKeys(phrase, vault.config, { language })
    await vault.register(keys.registration)
    return new WalletSession(vault, prover, keys)
  }

  /** Public address of the wallet's owner. Whoever pays this person needs it. */
  get owner(): bigint {
    return this.keys.owner
  }

  async view(): Promise<WalletView> {
    const { found, held } = await this.load()
    const approved = held.filter((h) => h.approved).map((h) => h.note.value)
    return {
      balance: sum(held.map((h) => h.note.value)),
      available: sum(approved),
      largest: approved.reduce((a, b) => (a > b ? a : b), 0n),
      payments: found.payments,
    }
  }

  /**
   * Proves a withdrawal of `amount` to `destination`. The rest stays in the wallet as change.
   * Nothing leaves the device until `send`.
   */
  async prepare(amount: bigint, destination: bigint): Promise<PreparedWithdrawal> {
    const context = withdrawContext(this.vault.config, destination, amount)
    if (amount <= 0n) throw new WalletError('amount')
    const { log, held } = await this.load()
    const note = pick(held, amount)
    const [change] = planOutputs(this.keys, note, [
      { owner: this.keys.owner, value: note.value - amount },
    ])
    const request = transactInputs(this.keys, log, note, change, context)
    const proof = await proveRequest(this.prover, request)
    const envelope = await seal(this.vault.config, change, {
      role: 'transfer',
      slot: 0,
      commitment: commitment(change),
      pub: this.keys.registration.pub,
    })
    const { nullifier } = noteIds(this.keys, note)
    return { call: { proof, destination, amount, envelope }, nullifier, change: change.value }
  }

  /** Sends a prepared withdrawal. If an earlier send already went through, returns that one. */
  async send(prepared: PreparedWithdrawal): Promise<Receipt> {
    try {
      return await this.vault.withdraw(prepared.call)
    } catch (err) {
      const done = await this.find(prepared)
      if (done) return done
      throw err
    }
  }

  /** Looks for a prepared withdrawal in the vault, for when the answer never came back. */
  async find({ nullifier, call }: PreparedWithdrawal): Promise<Receipt | undefined> {
    const context = withdrawContext(this.vault.config, call.destination, call.amount)
    const e = (await this.history()).find((x) => isSpend(x) && x.nullifier === nullifier)
    if (!e || !isSpend(e) || e.context !== context) return undefined
    return { tx: e.tx, height: e.height }
  }

  private async history(): Promise<readonly WalletEvent[]> {
    const { height, state } = await this.vault.tip()
    const log = await this.vault.read(1, height)
    await verifyHistory(this.vault.config, log, { finalState: state })
    return log
  }

  private async load() {
    const log = await this.history()
    const { found } = await scan(this.keys, log)
    const admitted = new Set(log.flatMap((e) => (e.kind === 'admit' ? [e.leaf] : [])))
    const approved = (n: Note): boolean => admitted.has(H(n.label))
    const { rows } = summarize(this.keys, log, found)
    const held: Held[] = rows
      .filter((r) => !r.spent && r.note.value > 0n)
      .map((r) => ({ note: r.note, approved: approved(r.note) }))
    const paymentOf = (f: FoundNote): Payment => ({
      height: f.at.height,
      value: f.note.value,
      approved: approved(f.note),
    })
    const payments = found.filter((f) => f.received && f.note.parent === 0n).map(paymentOf)
    return { log, held, found: { payments } }
  }
}

const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n)

/** The smallest approved note that covers `amount`, so larger ones stay whole. */
function pick(held: readonly Held[], amount: bigint): Note {
  const enough = held.filter((h) => h.note.value >= amount)
  const [best] = enough
    .filter((h) => h.approved)
    .sort((a, b) => (a.note.value < b.note.value ? -1 : 1))
  if (best) return best.note
  if (enough.length) throw new WalletError('waiting for approval')
  const total = sum(held.map((h) => h.note.value))
  throw new WalletError(total >= amount ? 'several withdrawals' : 'balance')
}

// SPDX-License-Identifier: GPL-3.0-or-later
// One open wallet: what it holds, and the steps of taking money out. Keys live only in this
// object. Nothing is stored or logged, so closing the page ends the wallet.
import {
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
import {
  ConnectionError,
  type Receipt,
  type Vault,
  type WithdrawCall,
  checkAddress,
  withdrawContext,
} from '../vault/vault.js'
import { type Part, choose } from './choose.js'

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
  readonly payments: readonly Payment[]
}

/** A proved withdrawal, ready to send. It can be sent again without paying twice. */
export interface PreparedWithdrawal {
  readonly call: WithdrawCall
  readonly nullifier: bigint
}

export interface Held {
  readonly note: Note
  readonly nullifier: bigint
  readonly approved: boolean
}

export class WalletSession {
  readonly #vault: Vault
  readonly #prover: Prover
  readonly #keys: WalletKeys

  private constructor(vault: Vault, prover: Prover, keys: WalletKeys) {
    this.#vault = vault
    this.#prover = prover
    this.#keys = keys
  }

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
    return this.#keys.owner
  }

  async view(): Promise<WalletView> {
    const { held, payments } = await this.#load()
    return {
      balance: sum(held),
      available: sum(held.filter((h) => h.approved)),
      payments,
    }
  }

  /** The withdrawals it takes to pay out `amount`. Each one spends a single note. */
  async plan(amount: bigint | 'all'): Promise<readonly Part[]> {
    return choose((await this.#load()).held, amount)
  }

  /**
   * Proves one part to `destination`, against the vault as it is now. Whatever the note holds
   * beyond that stays in the wallet as change. Nothing leaves the device until `send`.
   */
  async prove(part: Part, destination: bigint): Promise<PreparedWithdrawal> {
    checkAddress(destination)
    const { log, held } = await this.#load()
    // The same note every time: proving again with another one could pay twice.
    const input = held.find((h) => h.nullifier === part.nullifier)
    if (!input) throw new WalletError('spent')
    const keys = this.#keys
    const value = input.note.value - part.amount
    const [change] = planOutputs(keys, input.note, [{ owner: keys.owner, value }])
    const envelope = await seal(this.#vault.config, change, {
      role: 'transfer',
      slot: 0,
      commitment: commitment(change),
      pub: keys.registration.pub,
    })
    const call = { destination, amount: part.amount, envelope }
    const context = withdrawContext(this.#vault.config, call)
    const request = transactInputs(keys, log, input.note, change, context)
    const proof = await proveRequest(this.#prover, request)
    return { call: { ...call, proof }, nullifier: part.nullifier }
  }

  /**
   * Sends a prepared withdrawal, unless the vault shows an earlier send already went through.
   * When the answer is lost it looks there again. Only if it can't look is the error
   * `unanswered`.
   */
  async send(prepared: PreparedWithdrawal): Promise<Receipt> {
    const earlier = await this.find(prepared)
    if (earlier) return earlier
    try {
      return await this.#vault.withdraw(prepared.call)
    } catch (err) {
      const done = await this.find(prepared).catch(() => {
        throw new ConnectionError(true)
      })
      if (done) return done
      throw err
    }
  }

  /** Looks for a prepared withdrawal in the vault. */
  async find({ nullifier, call }: PreparedWithdrawal): Promise<Receipt | undefined> {
    const context = withdrawContext(this.#vault.config, call)
    const log = await this.#history()
    const e = log.filter(isSpend).find((x) => x.nullifier === nullifier && x.context === context)
    return e && { tx: e.tx, height: e.height }
  }

  async #history(): Promise<readonly WalletEvent[]> {
    const { height, state } = await this.#vault.tip()
    const log = await this.#vault.read(1, height)
    await verifyHistory(this.#vault.config, log, { finalState: state })
    return log
  }

  async #load() {
    const log = await this.#history()
    const { found } = await scan(this.#keys, log)
    const admitted = new Set(log.flatMap((e) => (e.kind === 'admit' ? [e.leaf] : [])))
    const approved = (n: Note): boolean => admitted.has(H(n.label))
    const held: Held[] = summarize(this.#keys, log, found)
      .rows.filter((r) => !r.spent && r.note.value > 0n)
      .map(({ note, nullifier }) => ({ note, nullifier, approved: approved(note) }))
    const payments: Payment[] = found
      .filter((f) => f.received && f.note.parent === 0n)
      .map((f) => ({ height: f.at.height, value: f.note.value, approved: approved(f.note) }))
    return { log, held, payments }
  }
}

const sum = (held: readonly Held[]): bigint => held.reduce((total, h) => total + h.note.value, 0n)

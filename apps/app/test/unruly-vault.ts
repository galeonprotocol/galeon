// SPDX-License-Identifier: GPL-3.0-or-later
// A vault on a bad network: answers get lost, calls land late or never, and reads come from a
// node that is behind. It keeps its own rules, apart from the simulated vault's, and checks every
// withdrawal proof for real. `Luck` decides what goes wrong.
import {
  type AdmitEvent,
  type DepositEvent,
  type EventPosition,
  type ExitEvent,
  type KeyEvent,
  type Proof,
  type TransactEvent,
  type VaultState,
  type WalletEvent,
  H,
  MODULUS,
  NO_SOURCE,
  Trees,
  WalletError,
  commitment,
  depositId,
  outputLeaves,
  spentNullifiers,
  precommitment,
  seal,
  vaultStateOf,
  withdrawContext,
} from '@galeon/wallet-core'
import {
  ConnectionError,
  type Receipt,
  type ReturnCall,
  RevertedError,
  type SignKeys,
  type Vault,
  type VaultHistory,
  type WithdrawCall,
  withdrawTerms,
} from '../src/vault/vault.js'
import { VAULT, verify } from './setup.js'

export type Fate =
  /** Lands, and the answer arrives. */
  | 'lands'
  /** Lands, and the answer is lost. */
  | 'silent'
  /** The answer is lost and it lands some steps later, if the vault still takes it. */
  | 'late'
  /** Never arrives, and nobody can tell. */
  | 'lost'
  /** The connection is down before it leaves. */
  | 'unsent'

export interface Luck {
  fate(): Fate
  /** Blocks the next read is behind, or `down` when nothing answers. */
  behind(): number | 'down'
  /** Steps until a late call lands. */
  delay(): number
  /** Seconds that pass at each step. */
  seconds(): number
  /** Whether someone else changes the vault at this step. */
  stir(): boolean
}

export interface Rules {
  /** Refuses an old root before it looks whether the note is spent. */
  readonly rootFirst: boolean
  /** How many earlier states a proof may be made against. */
  readonly oldRoots: number
}

export const CALM: Luck = {
  fate: () => 'lands',
  behind: () => 0,
  delay: () => 1,
  seconds: () => 1,
  stir: () => false,
}

type Fields<T> = T extends WalletEvent ? Omit<T, keyof EventPosition> : never
const randomField = (): bigint =>
  crypto.getRandomValues(new Uint8Array(48)).reduce((x, byte) => (x << 8n) | BigInt(byte), 0n) %
  MODULUS
const hex32 = (): string => randomField().toString(16).padStart(64, '0')

export class UnrulyVault implements Vault {
  readonly identity = VAULT
  luck: Luck = CALM
  /** Every payout still in the chain, in order. */
  readonly payouts: { destination: bigint; amount: bigint; height: number }[] = []
  readonly #log: WalletEvent[] = []
  /** Hashing the trees and checking proofs are slow, and both are asked for again and again. */
  readonly #states = new Map<number, VaultState>()
  readonly #valid = new WeakMap<Proof, Promise<boolean>>()
  #clock = 1_800_000_000
  #late: { readonly call: WithdrawCall | ReturnCall; steps: number }[] = []

  constructor(private readonly rules: Rules = { rootFirst: true, oldRoots: 0 }) {}

  get paid(): bigint {
    return this.payouts.reduce((sum, p) => sum + p.amount, 0n)
  }

  async history(): Promise<VaultHistory> {
    await this.#step()
    const behind = this.luck.behind()
    if (behind === 'down') throw new ConnectionError()
    // Never further back than the money, so that a read is late and not empty.
    const kept = this.#log.findLastIndex((e) => e.kind === 'deposit') + 2
    const log = this.#log.slice(0, Math.max(kept, this.#log.length - behind))
    const late = log.length < this.#log.length
    const asOf = late ? log[log.length - 1].time : BigInt(this.#clock)
    const settled = { height: log.length, time: asOf }
    return { log, state: this.#state(log.length), time: BigInt(this.#clock), asOf, settled }
  }

  async register(owner: bigint, sign: SignKeys): Promise<Receipt> {
    const terms = { keystore: VAULT.vault, nonce: 0n, deadline: BigInt(this.#clock + 600) }
    const { keys } = await sign(terms)
    if (keys.owner !== owner) throw new WalletError('owner')
    return this.#emit<KeyEvent>({ kind: 'key', ...keys })
  }

  async viewingKey(owner: bigint): Promise<string | undefined> {
    return this.#log.find((e): e is KeyEvent => e.kind === 'key' && e.owner === owner)?.pub
  }

  async ether(): Promise<bigint> {
    return 0n
  }

  /** An approved payment to `owner`, without a proof: these tests are about what goes out. */
  async fund(owner: bigint, value: bigint): Promise<void> {
    const base = { owner, secret: randomField(), token: VAULT.token, value }
    const origin = precommitment(base)
    const label = H(origin, randomField())
    const cm = commitment({ ...base, label })
    const history = { origin, id: depositId(VAULT, cm), source: NO_SOURCE, parent: 0n }
    const pub = await this.viewingKey(owner)
    const at = { role: 'deposit', slot: 0, commitment: cm, pub } as const
    const envelope = await seal(VAULT, { ...base, label, ...history }, at)
    this.#emit<DepositEvent>((time) => ({
      ...{ kind: 'deposit', funder: 1n, token: VAULT.token, value, aspEnvelope: '' },
      ...{ outputs: this.#leaf(cm, time), envelopes: [envelope] },
    }))
    this.#emit<AdmitEvent>({ kind: 'admit', leaf: H(label) })
  }

  withdraw(call: WithdrawCall): Promise<Receipt> {
    return this.#take(call)
  }

  publicReturn(call: ReturnCall): Promise<Receipt> {
    return this.#take(call)
  }

  async #take(call: WithdrawCall | ReturnCall): Promise<Receipt> {
    await this.#step()
    const fate = this.luck.fate()
    if (fate === 'unsent') throw new ConnectionError()
    // Whoever sends it tries it first, and then holds a call that can still land.
    await this.#check(call).catch((err: unknown) => {
      throw err instanceof WalletError ? new RevertedError(err.reason) : err
    })
    if (fate === 'lands') return this.#land(call)
    if (fate === 'silent') await this.#land(call)
    if (fate === 'late') this.#late.push({ call, steps: this.luck.delay() })
    throw new ConnectionError(true)
  }

  /** One moment of the network: time passes, others act and late calls land. */
  async #step(): Promise<void> {
    this.#clock += this.luck.seconds()
    if (this.luck.stir()) this.stir()
    for (const x of this.#late) x.steps--
    const due = this.#late.filter((x) => x.steps <= 0)
    this.#late = this.#late.filter((x) => x.steps > 0)
    for (const { call } of due) {
      await this.#land(call).catch((err: unknown) => {
        if (!(err instanceof WalletError)) throw err
      })
    }
  }

  /** Everything still on its way arrives now. */
  async settle(): Promise<void> {
    for (const x of this.#late) x.steps = 0
    await this.#step()
  }

  /** The chain replaces its last blocks, from `height` on, with an empty one. */
  replace(height: number): void {
    this.#log.length = height - 1
    for (const length of this.#states.keys()) if (length >= height) this.#states.delete(length)
    const kept = this.payouts.filter((p) => p.height < height)
    this.payouts.splice(0, this.payouts.length, ...kept)
    this.#clock++
  }

  /** Someone else changes the vault. */
  stir(): void {
    this.#emit<AdmitEvent>({ kind: 'admit', leaf: randomField() })
  }

  /** Lets `seconds` pass with no more news than an empty block. */
  wait(seconds: number): void {
    this.#clock += seconds
  }

  async #check(call: WithdrawCall | ReturnCall): Promise<void> {
    const refuse = (reason: string): never => {
      throw new WalletError(reason)
    }
    if ('terms' in call) {
      const { commitment: cm, keystoreRoot, owner, value, label, deadline } = call.terms
      if (this.#spent(call.nullifier)) refuse('spent')
      if (BigInt(this.#clock) >= deadline) refuse('deadline')
      const said = [call.nullifier, cm, keystoreRoot, owner, value, VAULT.token, label]
      if (call.proof.publicSignals.join() !== said.join()) refuse('signals')
      if (keystoreRoot !== this.#state(this.#log.length).keystore.root) refuse('old root')
      if (!outputLeaves(this.#log).some((x) => x.cm === cm)) refuse('note')
      if (!(await this.#verified('ragequit', call.proof))) refuse('proof')
      return
    }
    const signals = call.proof.publicSignals.map(BigInt)
    const [nullifier, , ...rest] = signals
    const spent = this.#spent(nullifier)
    if (spent && !this.rules.rootFirst) refuse('spent')
    const current = Array.from({ length: this.rules.oldRoots + 1 }, (_, i) =>
      this.#roots(this.#log.length - i)
    )
    if (!current.includes(rest.slice(0, 3).join())) refuse('old root')
    if (spent) refuse('spent')
    if (BigInt(this.#clock) >= call.deadline) refuse('deadline')
    const context = withdrawContext(VAULT, withdrawTerms(call))
    if (rest.slice(3).join() !== [call.amount, VAULT.token, context].join()) refuse('signals')
    if (!(await this.#verified('transact_1x1', call.proof))) refuse('proof')
  }

  #spent(nullifier: bigint): boolean {
    return spentNullifiers(this.#log).includes(nullifier)
  }

  #verified(circuit: 'transact_1x1' | 'ragequit', proof: Proof): Promise<boolean> {
    const valid = this.#valid.get(proof) ?? verify(circuit, proof)
    this.#valid.set(proof, valid)
    return valid
  }

  /** The vault after its first `length` events. It never changes them, so each is kept. */
  #state(length: number): VaultState {
    const log = this.#log.slice(0, length)
    const state = this.#states.get(length) ?? vaultStateOf(Trees.of(log), log)
    this.#states.set(length, state)
    return state
  }

  #roots(length: number): string {
    const { state, keystore, asp } = this.#state(length)
    return [state, keystore, asp].map((t) => t.root).join()
  }

  async #land(call: WithdrawCall | ReturnCall): Promise<Receipt> {
    await this.#check(call)
    if ('terms' in call) {
      const receipt = this.#emit<ExitEvent>({ kind: 'exit', nullifier: call.nullifier })
      const { owner, value } = call.terms
      this.payouts.push({ destination: owner, amount: value, height: receipt.height })
      return receipt
    }
    const [nullifier, cm] = call.proof.publicSignals.map(BigInt)
    const receipt = this.#emit<TransactEvent>((time) => ({
      ...{ kind: 'transact_1x1', nullifier, amountOut: call.amount },
      ...{ outputs: this.#leaf(cm, time), envelopes: [call.envelope] },
    }))
    this.payouts.push({
      destination: call.destination,
      amount: call.amount,
      height: receipt.height,
    })
    return receipt
  }

  #leaf = (cm: bigint, time: bigint) => [{ cm, time, leaf: outputLeaves(this.#log).length }]

  #emit<T extends WalletEvent>(fields: Fields<T> | ((time: bigint) => Fields<T>)): Receipt {
    const { chain, vault, version } = VAULT
    const time = BigInt(++this.#clock)
    const height = this.#log.length + 1
    const at = { height, tx: hex32(), index: 0, blockHash: hex32(), time, final: true }
    const own = typeof fields === 'function' ? fields(time) : fields
    this.#log.push({ ...at, chain, vault, version, ...own } as unknown as WalletEvent)
    return { tx: at.tx, height }
  }
}

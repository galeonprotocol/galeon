// SPDX-License-Identifier: GPL-3.0-or-later
// Simulated public events for tests. Not a vault design: no fees, routes or settlement.
import { generateMnemonic } from '@scure/bip39'
import { wordlist as english } from '@scure/bip39/wordlists/english.js'
import { wordlist as spanish } from '@scure/bip39/wordlists/spanish.js'
import {
  type AdmitEvent,
  type DepositEvent,
  type KeyEvent,
  type EventPosition,
  type Note,
  type NoteSource,
  type OutputLeaf,
  type Payout,
  type ReceiptEvent,
  type TransactEvent,
  type VaultConfig,
  type WalletEvent,
  type WalletKeys,
  H,
  NO_SOURCE,
  Trees,
  aspPayload,
  commitment,
  deriveKeys,
  depositInputs,
  latestKeys,
  nullifier,
  open,
  outputLeaves,
  planDeposit,
  planOutputs,
  rootOf,
  seal,
  transactInputs,
  viewingKem,
} from '../src/index.js'
import { randomBytes, toHex } from '../src/bytes.js'

/** Public test phrase. Never for real funds. */
export const PHRASE = Array(11).fill('ábaco').join(' ') + ' abierto'
export const CONFIG: VaultConfig = { chain: 31337n, vault: 101n, token: 102n, version: 1n }
export const UNIT = 1_000_000n
/** Accounts the test wallet deposits from in the scenario. */
export const FUNDING = [600n, 601n]
const BIRTHDAY = 1

export interface Asp {
  readonly view: CryptoKeyPair
  readonly pub: string
}

export async function makeAsp(): Promise<Asp> {
  const view = await viewingKem.generateKeyPair()
  return { view, pub: toHex(new Uint8Array(await viewingKem.serializePublicKey(view.publicKey))) }
}

type Fields<T> = T extends WalletEvent ? Omit<T, keyof EventPosition> : never

export class Chain {
  readonly log: WalletEvent[] = []
  readonly config: VaultConfig

  constructor(config: VaultConfig = CONFIG) {
    this.config = config
  }

  position(): EventPosition {
    const height = BIRTHDAY + this.log.length
    const { chain, vault, version } = this.config
    const time = 1800000000n + BigInt(height)
    const random = () => toHex(randomBytes(32))
    return {
      height,
      time,
      tx: random(),
      index: 0,
      blockHash: random(),
      final: true,
      chain,
      vault,
      version,
    }
  }

  emit<T extends WalletEvent>(fields: Fields<T>): T {
    const e = { ...this.position(), ...fields } as unknown as T
    this.log.push(e)
    return e
  }

  outputs(notes: readonly Note[]): OutputLeaf[] {
    const time = this.position().time
    const start = outputLeaves(this.log).length
    return notes.map((n, i) => ({ cm: commitment(n), time, leaf: start + i }))
  }

  register(w: WalletKeys): void {
    this.emit<KeyEvent>({ kind: 'key', ...w.registration })
  }

  receipt(to: bigint, amount: bigint): ReceiptEvent {
    return this.emit<ReceiptEvent>({
      kind: 'receipt',
      from: 501n,
      to,
      token: this.config.token,
      amount,
    })
  }

  pubOf(owner: bigint): string | undefined {
    return latestKeys(this.log).find((k) => k.owner === owner)?.pub
  }

  context(): bigint {
    return H(BigInt(this.position().height))
  }

  /** A deposit event for any commitment and envelope, with its label admitted if given. */
  rawDeposit(cm: bigint, value: bigint, envelope: string, label?: bigint): DepositEvent {
    const context = this.context()
    const token = this.config.token
    const outputs = [{ cm, time: this.position().time, leaf: outputLeaves(this.log).length }]
    const e = this.emit<DepositEvent>({
      kind: 'deposit',
      depositor: 1n,
      funder: 1n,
      token,
      value,
      context,
      outputs,
      envelopes: [envelope],
      aspEnvelope: '',
      publicSignals: [cm, token, value, context].map(String),
    })
    if (label !== undefined) this.emit<AdmitEvent>({ kind: 'admit', leaf: H(label) })
    return e
  }
}

export async function deposit(
  chain: Chain,
  w: WalletKeys,
  asp: Asp,
  value: bigint,
  counter: bigint,
  receipt?: ReceiptEvent,
  depositor?: bigint
): Promise<Note> {
  const source: NoteSource = receipt ? { tx: receipt.tx, index: receipt.index } : NO_SOURCE
  const plan = planDeposit(w, value, counter, source)
  const cm = plan.commitment
  const c = chain.config
  const aspEnvelope = await seal(c, aspPayload(plan), {
    role: 'asp',
    slot: 0,
    commitment: cm,
    pub: asp.pub,
  })
  const opened = await open(c, aspEnvelope, asp, { role: 'asp', slot: 0, commitment: cm })
  const target = { role: 'deposit' as const, slot: 0, commitment: cm, pub: chain.pubOf(w.owner) }
  const envelopes = [await seal(c, plan.note, target)]
  const context = chain.context()
  const signals = depositInputs(plan, context).publicSignals
  chain.emit<DepositEvent>({
    kind: 'deposit',
    depositor: depositor ?? receipt?.to ?? w.owner,
    funder: receipt?.to ?? w.owner,
    token: c.token,
    value,
    context,
    outputs: chain.outputs([plan.note]),
    envelopes,
    aspEnvelope,
    publicSignals: signals.map(String),
  })
  chain.emit<AdmitEvent>({ kind: 'admit', leaf: H(opened.label) })
  return plan.note
}

export async function spend(
  chain: Chain,
  w: WalletKeys,
  input: Note,
  payouts: readonly Payout[],
  secretOf?: (i: number) => bigint,
  adjust: (outputs: Note[]) => Note[] = (x) => x
): Promise<Note[]> {
  const outputs = adjust(planOutputs(w, input, payouts, secretOf))
  const c = chain.config
  const cms = outputs.map(commitment)
  const envelopes = await Promise.all(
    outputs.map((n, slot) =>
      seal(c, n, { role: 'transfer', slot, commitment: cms[slot], pub: chain.pubOf(n.owner) })
    )
  )
  const amountOut = input.value - outputs.reduce((s, n) => s + n.value, 0n)
  const context = chain.context()
  const nf = nullifier(w.nk, commitment(input))
  let signals: readonly bigint[]
  if (outputs.length === 1) {
    signals = transactInputs(w, chain.log, input, outputs[0], context).publicSignals
  } else {
    const t = Trees.of(chain.log)
    const roots = [t.state, t.keystore, t.asp].map(rootOf)
    signals = [nf, ...cms, ...roots, amountOut, amountOut ? c.token : 0n, context]
  }
  chain.emit<TransactEvent>({
    kind: outputs.length === 1 ? 'transact_1x1' : 'transact_1x5',
    nullifier: nf,
    amountOut,
    context,
    outputs: chain.outputs(outputs),
    envelopes,
    publicSignals: signals.map(String),
  })
  return outputs
}

export const randomPhrase = (i: number): string => generateMnemonic(i % 2 ? english : spanish)

export interface Scenario {
  readonly chain: Chain
  readonly asp: Asp
  readonly rotated: WalletKeys
  readonly original: Note[]
  readonly others: WalletKeys[]
  readonly grants: Note[]
  readonly sent: Note
}

/** Two deposits, two partial withdrawals with change and a rotation between them, then a payroll. */
export async function scenario(config: VaultConfig = CONFIG): Promise<Scenario> {
  const chain = new Chain(config)
  const asp = await makeAsp()
  const w = await deriveKeys(PHRASE, config)
  const others = await Promise.all(
    Array.from({ length: 6 }, (_, i) => deriveKeys(randomPhrase(i), config))
  )
  const [ngo, a, b, c, d, forward] = others
  for (const person of [w, ...others]) chain.register(person)
  const own: Note[] = []
  for (let i = 0n; i < 2n; i++) {
    const r = chain.receipt(600n + i, UNIT)
    own.push(await deposit(chain, w, asp, UNIT, i, r))
  }
  const [first] = await spend(chain, w, own[0], [{ owner: w.owner, value: 600000n }])
  const rotated = await deriveKeys(PHRASE, config, { rotation: 1 })
  chain.register(rotated)
  const [last] = await spend(chain, rotated, first, [{ owner: w.owner, value: 400000n }])
  const treasury = await deposit(chain, ngo, asp, 5n * UNIT, 0n)
  const payroll = [a, b, c, d, ngo].map((x) => ({ owner: x.owner, value: UNIT }))
  const grants = await spend(chain, ngo, treasury, payroll, (i) =>
    i < 4 ? ngo.grantSecret(0, BigInt(i), 1n, BigInt(i)) : ngo.secret('NOTE', 0n, BigInt(i))
  )
  const [sent] = await spend(chain, a, grants[0], [{ owner: forward.owner, value: UNIT }])
  await spend(chain, forward, sent, [{ owner: forward.owner, value: 500000n }])
  await spend(chain, b, grants[1], [{ owner: b.owner, value: 0n }])
  return { chain, asp, rotated, original: [...own, first, last], others, grants, sent }
}

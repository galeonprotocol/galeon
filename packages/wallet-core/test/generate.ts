// SPDX-License-Identifier: GPL-3.0-or-later
// Large simulated histories for restore tests and benchmarks. Not a vault design.
import {
  type AdmitEvent,
  type DepositEvent,
  type EventPosition,
  type KeyEvent,
  type Note,
  type ReceiptEvent,
  type TransactEvent,
  type VaultConfig,
  type WalletEvent,
  type WalletKeys,
  H,
  Trees,
  aspPayload,
  commitment,
  deriveKeys,
  depositInputs,
  nullifier,
  planDeposit,
  planOutputs,
  rootOf,
  seal,
} from '../src/index.js'
import { randomBytes, toHex } from '../src/bytes.js'
import { CONFIG, FUNDING, PHRASE, type Asp, makeAsp, randomPhrase } from './fixture.js'

interface Party {
  readonly keys: WalletKeys
  readonly nk: bigint
  readonly notes: Note[]
  counter: bigint
}

type Fields<T> = T extends WalletEvent ? Omit<T, keyof EventPosition> : never

/** A history built in one pass, with trees kept alongside for the proofs' public signals. */
class Builder {
  readonly log: WalletEvent[] = []
  readonly trees = new Trees()
  readonly pubs = new Map<bigint, string>()
  leaves = 0

  constructor(readonly config: VaultConfig) {}

  emit<T extends WalletEvent>(fields: Fields<T>): T {
    const height = 1 + this.log.length
    const { chain, vault, version } = this.config
    const random = () => toHex(randomBytes(32))
    const position = { height, time: 1800000000n + BigInt(height), index: 0, final: true }
    const e = { ...position, tx: random(), blockHash: random(), chain, vault, version, ...fields }
    this.log.push(e as unknown as WalletEvent)
    this.trees.apply(e as unknown as WalletEvent)
    return e as unknown as T
  }

  outputs(cms: readonly bigint[]) {
    const time = 1800000000n + BigInt(1 + this.log.length)
    return cms.map((cm) => ({ cm, time, leaf: this.leaves++ }))
  }

  context = (): bigint => H(BigInt(1 + this.log.length))
}

async function depositFor(b: Builder, p: Party, asp: Asp, value: bigint, funder: bigint) {
  const r = b.emit<ReceiptEvent>({
    kind: 'receipt',
    from: 501n,
    to: funder,
    token: b.config.token,
    amount: value,
  })
  const plan = planDeposit(p.keys, value, p.counter++, { tx: r.tx, index: r.index })
  const cm = plan.commitment
  const c = b.config
  const aspTarget = { role: 'asp' as const, slot: 0, commitment: cm, pub: asp.pub }
  const target = {
    role: 'deposit' as const,
    slot: 0,
    commitment: cm,
    pub: b.pubs.get(p.keys.owner),
  }
  const context = b.context()
  b.emit<DepositEvent>({
    kind: 'deposit',
    funder,
    token: c.token,
    value,
    context,
    outputs: b.outputs([cm]),
    envelopes: [await seal(c, plan.note, target)],
    aspEnvelope: await seal(c, aspPayload(plan), aspTarget),
    publicSignals: depositInputs(plan, context).publicSignals.map(String),
  })
  b.emit<AdmitEvent>({ kind: 'admit', leaf: H(plan.note.label) })
  p.notes.push(plan.note)
}

async function transfer(b: Builder, from: Party, to: readonly Party[], keep = 1n) {
  const input = from.notes.shift() as Note
  const share = (input.value - keep) / BigInt(to.length)
  const payouts = to.map((x) => ({ owner: x.keys.owner, value: share }))
  const outputs = planOutputs(from.keys, input, payouts)
  const c = b.config
  const cms = outputs.map(commitment)
  const envelopes = await Promise.all(
    outputs.map((n, slot) =>
      seal(c, n, { role: 'transfer', slot, commitment: cms[slot], pub: b.pubs.get(n.owner) })
    )
  )
  const amountOut = input.value - outputs.reduce((s, n) => s + n.value, 0n)
  const context = b.context()
  const nf = nullifier(from.nk, commitment(input))
  const roots = [b.trees.state, b.trees.keystore, b.trees.asp].map(rootOf)
  const signals = [nf, ...cms, ...roots, amountOut, amountOut ? c.token : 0n, context]
  b.emit<TransactEvent>({
    kind: outputs.length === 1 ? 'transact_1x1' : 'transact_1x5',
    nullifier: nf,
    amountOut,
    context,
    outputs: b.outputs(cms),
    envelopes,
    publicSignals: signals.map(String),
  })
  outputs.forEach((n, i) => to[i].notes.push(n))
}

export interface History {
  readonly log: WalletEvent[]
  readonly phrase: string
  readonly config: VaultConfig
  readonly accounts: readonly bigint[]
}

const UNIT = 1_000_000_000n

/**
 * `payments` deposits and transfers. About one in five involves the restored wallet: its
 * own deposits and change, and payments to it. Every 50th is a five-way payroll.
 */
export async function generateHistory(payments: number, config = CONFIG): Promise<History> {
  const b = new Builder(config)
  const asp = await makeAsp()
  const party = async (keys: Promise<WalletKeys>): Promise<Party> => {
    const k = await keys
    return { keys: k, nk: k.nk, notes: [], counter: 0n }
  }
  const me = await party(deriveKeys(PHRASE, config))
  const others = await Promise.all(
    Array.from({ length: 8 }, (_, i) => party(deriveKeys(randomPhrase(i), config)))
  )
  for (const p of [me, ...others]) {
    const r = p.keys.registration
    b.pubs.set(r.owner, r.pub)
    b.emit<KeyEvent>({ kind: 'key', ...r })
  }
  for (let i = 0; i < payments; i++) {
    const other = others[i % others.length]
    const step = i % 10
    if (step === 0 || (step === 1 && !me.notes.length)) {
      await depositFor(b, me, asp, UNIT, FUNDING[i % FUNDING.length])
    } else if (step === 1) await transfer(b, me, [me])
    else if (!other.notes.length) await depositFor(b, other, asp, UNIT, 700n + BigInt(i % 3))
    else if (step === 2) await transfer(b, other, [me])
    else if (i % 50 === 9) await transfer(b, other, [me, ...others.slice(0, 4)])
    else await transfer(b, other, [others[(i + 1) % others.length]])
  }
  return { log: b.log, phrase: PHRASE, config, accounts: FUNDING }
}

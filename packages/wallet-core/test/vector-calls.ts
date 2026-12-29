// SPDX-License-Identifier: GPL-3.0-or-later
// Reads the shared vectors, and asks the wallet's own code for the calls in signals.json.
import { readFileSync } from 'node:fs'
import {
  type CircuitName,
  type CircuitRequest,
  type DepositTerms,
  type Note,
  type VaultConfig,
  type VaultIdentity,
  type WalletEvent,
  type WalletKeys,
  type WithdrawTerms,
  depositContext,
  depositInputs,
  deriveKeys,
  planDeposit,
  planOutputs,
  ragequitInputs,
  transactInputs,
  withdrawContext,
} from '../src/index.js'
import { PHRASE } from './fixture.js'

export type Text = Record<string, string>
/** An object of a file, whose other fields are text too. */
export type Named = Text & { name: string }
export interface TreeFile {
  maxDepth: string
  entries: Text[]
  roots: { size: string; root: string }[]
  paths: { size: string; position: string; index: string; depth: string; siblings: string[] }[]
}
export type TreeName = 'keystore' | 'state' | 'approved'
export type Terms = Text & { shape: string[]; envelopes: string[] }

export interface Call {
  name: string
  circuit: CircuitName
  /** The calls a vault accepted before this one. Missing if no vault may ever accept it. */
  after?: string[]
  time?: string
  spends?: string
  makes?: string
  leaves?: Partial<Record<TreeName, string[]>>
  roots?: Partial<Record<TreeName, string>>
  terms?: Terms
  hash?: string
  context?: string
  signals: string[]
}
export interface Refusal {
  name: string
  call: string
  after: string[]
  /** Block time. */
  time: string
  terms?: Partial<Terms>
  hash?: string
  context?: string
  signals?: string[]
  proof?: string
  reason: string
}
export type EnvelopeFile = Named & { role: 'deposit' | 'transfer' | 'asp' }

export const read = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./vectors/${name}.json`, import.meta.url), 'utf8')) as T

export const notes = read<{ vault: Text; owners: Named[]; notes: Named[] }>('notes')
export const trees = read<Record<TreeName, TreeFile> & { keystore: { replaced: Text } }>('trees')
export const signals = read<{ order: Record<CircuitName, string[]>; calls: Call[] }>('signals')

export const bare = (hex: string): string => hex.replace(/^0x/, '')
export const byName = <T extends { name: string }>(list: readonly T[], name: string): T => {
  const found = list.find((x) => x.name === name)
  if (!found) throw new Error(`no vector: ${name}`)
  return found
}
const ints = <K extends string>(x: Text, ...names: K[]) =>
  Object.fromEntries(names.map((n) => [n, BigInt(x[n])])) as Record<K, bigint>

export const vault: VaultIdentity = {
  ...ints(notes.vault, 'chain', 'vault', 'token', 'version'),
  configId: bare(notes.vault.configId),
}

const depositTerms = (t: Terms): DepositTerms => ({
  ...ints(t, 'funder', 'commitment', 'value', 'fee', 'feeRecipient', 'deadline'),
  envelope: bare(t.envelope),
  aspEnvelope: bare(t.aspEnvelope),
})
const withdrawTerms = (t: Terms): WithdrawTerms => ({
  ...ints(t, 'destination', 'amountOut', 'fee', 'feeRecipient', 'adapter', 'deadline'),
  shape: [Number(t.shape[0]), Number(t.shape[1])],
  quoteId: bare(t.quoteId),
  envelopes: t.envelopes.map(bare),
})
export const contextOf = (circuit: CircuitName, t: Terms): bigint =>
  circuit === 'deposit'
    ? depositContext(vault, depositTerms(t)).context
    : withdrawContext(vault, withdrawTerms(t))
export const nonceOf = (t: Terms): string => depositContext(vault, depositTerms(t)).nonce

/** Events whose trees have the given entries of trees.json, and nothing else a wallet reads. */
export function logOf(leaves: Partial<Record<TreeName, string[]>>): WalletEvent[] {
  const chosen = (tree: TreeName) => (leaves[tree] ?? []).map((i) => trees[tree].entries[Number(i)])
  return [
    ...chosen('keystore').map((e) => ({
      kind: 'key',
      owner: BigInt(e.owner),
      nkh: BigInt(e.nullifyingKeyHash),
      auth: BigInt(e.authDigest),
    })),
    ...chosen('state').map((e, leaf) => ({
      kind: 'deposit',
      outputs: [{ cm: BigInt(e.commitment), time: BigInt(e.time), leaf }],
    })),
    ...chosen('approved').map((e) => ({ kind: 'admit', leaf: BigInt(e.leaf) })),
  ] as unknown as WalletEvent[]
}

export const ownerKeys = (name: string, config: VaultConfig = vault): Promise<WalletKeys> =>
  deriveKeys(PHRASE, config, { index: Number(byName(notes.owners, name).index) })

/** A note as the wallet makes it. Only the value and the owner come from the file. */
export async function walletNote(name: string): Promise<{ keys: WalletKeys; note: Note }> {
  const file = byName(notes.notes, name)
  // One note is in another token. The keys don't depend on it, only the note does.
  const config = { ...vault, token: BigInt(file.token) }
  const keys = await ownerKeys(file.owner, config)
  const value = BigInt(file.value)
  if (name.startsWith('deposit')) return { keys, note: planDeposit(keys, value, 0n).note }
  const spent = await walletNote('deposit')
  const [note] = planOutputs(keys, spent.note, [{ owner: keys.owner, value }])
  return { keys, note }
}

/** What the wallet would prove for a call. */
export async function requestOf(call: Call): Promise<CircuitRequest> {
  if (call.circuit === 'deposit') {
    const { keys, note } = await walletNote(call.makes!)
    return depositInputs(planDeposit(keys, note.value, 0n), contextOf('deposit', call.terms!))
  }
  const { keys, note } = await walletNote(call.spends!)
  const log = logOf(call.leaves!)
  if (call.circuit === 'ragequit') return ragequitInputs(keys, log, note)
  const out = await walletNote(call.makes!)
  return transactInputs(keys, log, note, out.note, contextOf('transact_1x1', call.terms!))
}

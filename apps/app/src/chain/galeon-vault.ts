// SPDX-License-Identifier: GPL-3.0-or-later
// How to talk to the deployed vault: its exported ABI on one side, the app's words on the other.
// Nothing else in the app knows the contract's names or how it packs its data.
import abi from '@galeon/vault-abi/GaleonVault.json'
import { type Proof, shapeWord } from '@galeon/wallet-core'
import {
  type EventMethodUntyped,
  type ParsedABI,
  createContract,
  decodeError,
  events,
} from 'micro-eth-signer/abi.js'
import { ConnectionError } from '../vault/vault.js'
import type { TreeSummary, VaultBinding, VaultLog, VaultSettings } from './binding.js'
import { hexAddress } from './rpc.js'

const parsed = abi as unknown as ParsedABI
const contract = createContract(parsed)

type Fields = Record<string, unknown>

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
function toBytes(hex: string): Uint8Array {
  const text = hex.replace(/^0x/, '')
  if (!/^([0-9a-f]{2})*$/i.test(text)) throw new Error('not hex')
  return Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16))
}

const encode = (name: string, args?: Fields | string): string =>
  '0x' + toHex(contract[name].encodeInput(args))

/** What doesn't decode is no answer. The node can be wrong, or the contract another one. */
function reading<T>(read: () => T): T {
  try {
    return read()
  } catch {
    throw new ConnectionError()
  }
}
const decode = <T>(name: string, data: string, read: (value: unknown) => T): T =>
  reading(() => read(contract[name].decodeOutput(toBytes(data))))

/** A count or a position. The trees are far too small for a larger one. */
function count(x: unknown): number {
  const n = Number(x as bigint)
  if (!Number.isSafeInteger(n)) throw new Error('count')
  return n
}
const number = (x: unknown): bigint => BigInt(x as bigint | string)
const text = (x: unknown): string => toHex(x as Uint8Array)
const tree = (x: unknown): TreeSummary => {
  const { root, size } = x as Fields
  return { root: number(root), size: count(size) }
}

const COORDINATE = 64
/** Bytes of a coordinate that can be other than zero. */
const USED = 48

/**
 * The points of a Groth16 proof as the vault's verifier takes them: A, B and C, 64 bytes for each
 * coordinate. For B, x and then y, and the real part of each comes first.
 */
export function proofBytes({ proof }: Proof): Uint8Array {
  const { pi_a: a, pi_b: b, pi_c: c } = proof as Record<string, readonly unknown[]>
  const points = [a, (b as string[][])[0], (b as string[][])[1], c]
  const hex = points.flatMap((pair) =>
    pair.slice(0, 2).map((x) => {
      const digits = BigInt(x as string).toString(16)
      if (!/^[0-9a-f]+$/.test(digits) || digits.length > 2 * USED) throw new Error('coordinate')
      return digits.padStart(2 * COORDINATE, '0')
    })
  )
  return toBytes(hex.join(''))
}

/** What each event says, for the ones the app reads. */
const LOGS: Readonly<Record<string, ((e: Fields) => VaultLog) | undefined>> = {
  NoteAdded: (e) => ({
    kind: 'note',
    leaf: count(e.leafIndex),
    commitment: number(e.commitment),
    time: number(e.timestamp),
    envelope: text(e.envelope),
  }),
  Deposit: (e) => ({
    kind: 'deposit',
    commitment: number(e.commitment),
    funder: number(e.funder),
    value: number(e.value),
    aspEnvelope: text(e.approvalsRecord),
  }),
  Withdrawal: (e) => ({
    kind: 'withdrawal',
    nullifiers: e.nullifiers as bigint[],
    amountOut: number(e.amountOut),
  }),
  PublicReturn: (e) => ({ kind: 'exit', nullifier: number(e.nullifier) }),
  KeysRegistered: (e) => ({
    kind: 'keys',
    keys: {
      owner: number(e.owner),
      nkh: number(e.nullifyingKeyHash),
      auth: number(e.authDigest),
      pub: text(e.viewingKey),
    },
  }),
}

/** Each event by its first topic. */
const byTopic = new Map<string | null, { name: string; event: EventMethodUntyped }>(
  Object.entries(events(parsed)).map(([name, event]) => {
    const inputs = parsed.find((x) => x.type === 'event' && x.name === name)?.inputs ?? []
    const nothing = Object.fromEntries(Array.from(inputs, (input) => [input.name, null]))
    return [event.topics(nothing)[0], { name, event }]
  })
)

/**
 * The refusals the app acts on. With an old root or too late, the wallet proves again. All others
 * keep the contract's own name, which is what whoever runs the scripts has to look up.
 */
export const REASONS: Readonly<Record<string, string | undefined>> = {
  ApprovedRootReplaced: 'old root',
  StateRootExpired: 'old root',
  UnknownRoot: 'old root',
  DeadlinePassed: 'deadline',
  NullifierAlreadySpent: 'spent',
  OwnerAlreadyRegistered: 'registered',
}

function reason(error: string): string {
  try {
    const { name } = decodeError(error, parsed) ?? { name: 'refused' }
    return REASONS[name] ?? name
  } catch {
    return 'refused'
  }
}

/** One of the vault's settings, which a function without arguments gives. */
const setting = <T>(name: string, read: (value: unknown) => T) => ({
  encode: () => encode(name),
  decode: (data: string) => decode(name, data, read),
})
const settings: { [K in keyof VaultSettings]: ReturnType<typeof setting<VaultSettings[K]>> } = {
  token: setting('token', number),
  keystore: setting('keystore', number),
  version: setting('version', number),
  configId: setting('configId', text),
  deploymentBlock: setting('deploymentBlock', count),
  approvalsKey: setting('approvalsEncryptionKey', text),
}

export const galeonVault: VaultBinding = {
  settings,
  release: { known: [1n], ...setting('release', number) },
  summary: {
    encode: () => encode('summary'),
    decode: (data) =>
      decode('summary', data, (value) => {
        const s = value as Fields
        return {
          state: tree(s.state),
          keystore: tree(s.keystore),
          approved: tree(s.approved),
          spentCount: count(s.spentCount),
          spentHash: text(s.spentHash),
          deliveredHash: text(s.deliveredHash),
        }
      }),
  },
  owner: {
    encode: (owner) => encode('ownerRecord', hexAddress(owner)),
    decode: (data) =>
      decode('ownerRecord', data, (value) => {
        const r = value as Fields
        const keys = {
          nkh: number(r.nullifyingKeyHash),
          auth: number(r.authDigest),
          pub: text(r.viewingKey),
        }
        return { keys: r.registered === true ? keys : undefined, nonce: number(r.nonce) }
      }),
  },
  encodeRegister: ({ keys, nonce, deadline, signature }) =>
    encode('register', {
      owner: hexAddress(keys.owner),
      nullifyingKeyHash: keys.nkh,
      authDigest: keys.auth,
      viewingKey: toBytes(keys.pub),
      nonce,
      deadline,
      signature: toBytes(signature),
    }),
  encodeWithdraw: ({ proof, ...terms }) => {
    const [nullifier, commitment, state, keystore, approved] = proof.publicSignals.map(BigInt)
    return encode('withdraw', {
      nullifier,
      commitment,
      roots: { state, keystore, approved },
      terms: {
        shape: shapeWord(terms.shape),
        destination: hexAddress(terms.destination),
        amountOut: terms.amountOut,
        fee: terms.fee,
        feeRecipient: hexAddress(terms.feeRecipient),
        adapter: hexAddress(terms.adapter),
        quoteId: toBytes(terms.quoteId),
        deadline: terms.deadline,
      },
      envelopes: terms.envelopes.map(toBytes),
      proof: proofBytes(proof),
    } satisfies Fields)
  },
  encodeDeposit: ({ proof, envelope, aspEnvelope, funder, feeRecipient, ...terms }) =>
    encode('deposit', {
      terms: {
        funder: hexAddress(funder),
        commitment: terms.commitment,
        value: terms.value,
        fee: terms.fee,
        feeRecipient: hexAddress(feeRecipient),
        deadline: terms.deadline,
      },
      envelope: toBytes(envelope),
      approvalsRecord: toBytes(aspEnvelope),
      proof: proofBytes(proof),
    }),
  encodePublicReturn: ({ nullifier, terms, proof }) =>
    encode('publicReturn', {
      nullifier,
      terms: {
        ...terms,
        owner: hexAddress(terms.owner),
        feeRecipient: hexAddress(terms.feeRecipient),
      },
      signature: new Uint8Array(),
      proof: proofBytes(proof),
    }),
  encodeApprovals: ({ root, size }) => encode('publishApprovals', { root, size: BigInt(size) }),
  decodeLog: ({ topics, data }) => {
    const found = byTopic.get(topics[0])
    const read = found && LOGS[found.name]
    // The others repeat what these and the summary say.
    if (!read) return undefined
    return reading(() => read(found.event.decode([...topics], data) as Fields))
  },
  reason,
}

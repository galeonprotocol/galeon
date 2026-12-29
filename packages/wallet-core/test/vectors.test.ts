// SPDX-License-Identifier: GPL-3.0-or-later
// The vectors a vault contract also runs, against this package. vectors/shared.py made the values
// without this code, and vectors/proofs.ts made the proofs.
import { describe, expect, it } from 'vitest'
import {
  type Note,
  type WalletEvent,
  DEPTH,
  H,
  MODULUS,
  NOTE_TAG,
  Trees,
  aspPayload,
  deriveKeys,
  envelopeJob,
  envelopeParts,
  keyLeaf,
  merklePath,
  noteAddressHash,
  noteIds,
  ENVELOPE_SIZE,
  ROLES,
  open,
  planDeposit,
  precommitment,
  registrationMessage,
  registrationSigner,
  rootOf,
  stateLeaf,
  viewingKem,
} from '../src/index.js'
import { fromHex, toHex } from '../src/bytes.js'
import { keccak } from '../src/calls.js'
import { ENVELOPE_INFO, decryptEnvelope } from '../src/envelope.js'
import { PHRASE } from './fixture.js'
import { rejection } from './helpers.js'
import {
  type EnvelopeFile,
  type Text,
  type TreeName,
  bare,
  byName,
  logOf,
  notes,
  ownerKeys,
  read,
  trees,
  vault,
  walletNote,
} from './vector-calls.js'

describe('poseidon.json', () => {
  type Hash = { inputs: string[]; hash: string }
  const file = read<{ modulus: string; noteTag: string; hashes: Hash[]; refused: Hash[] }>(
    'poseidon'
  )

  it('has the hashes of this package', () => {
    expect(BigInt(file.modulus)).toBe(MODULUS)
    expect(BigInt(file.noteTag)).toBe(NOTE_TAG)
    expect(file.hashes).toHaveLength(8)
    for (const { inputs, hash } of file.hashes) {
      expect(H(...inputs.map(BigInt))).toBe(BigInt(hash))
    }
  })

  it('has inputs that are refused and never reduced', async () => {
    expect(file.refused).toHaveLength(4)
    for (const { inputs } of file.refused) {
      expect(await rejection(() => H(...inputs.map(BigInt)))).toBe('noncanonical field')
    }
  })
})

describe('notes.json', () => {
  it('has the keys the test phrase gives in this vault', async () => {
    for (const o of notes.owners) {
      expect(o.rotation).toBe('0')
      const keys = await ownerKeys(o.name)
      expect([keys.nk, keys.rk]).toEqual([BigInt(o.nullifyingKey), BigInt(o.revocationKey)])
      expect(keys.registration).toEqual({
        owner: BigInt(o.owner),
        nkh: BigInt(o.nullifyingKeyHash),
        auth: BigInt(o.authDigest),
        pub: bare(o.pub),
      })
    }
  })

  it('has the notes the wallet plans', async () => {
    expect(notes.notes).toHaveLength(6)
    for (const n of notes.notes) {
      const { keys, note } = await walletNote(n.name)
      expect([note.owner, note.secret, note.token, note.label]).toEqual([
        keys.owner,
        ...[n.secret, n.token, n.label].map(BigInt),
      ])
      expect(noteAddressHash(note)).toBe(BigInt(n.noteAddressHash))
      expect(precommitment(note)).toBe(BigInt(n.precommitment))
      expect(noteIds(keys, note)).toEqual({
        commitment: BigInt(n.commitment),
        nullifier: BigInt(n.nullifier),
      })
      if (n.depositSecret) {
        expect(planDeposit(keys, note.value, 0n).depositSecret).toBe(BigInt(n.depositSecret))
        expect(H(precommitment(note), BigInt(n.depositSecret))).toBe(note.label)
      }
    }
  })
})

describe('registrations.json', () => {
  type Field = { name: string; type: string; value: string }
  type Signed = { name: string; domain: Text; type: string; fields: Field[]; signature: string }

  it('has the signature of each owner over the message of the wallet', async () => {
    const file = read<Signed[]>('registrations')
    expect(file.map((x) => x.name)).toEqual(['alice', 'bob', 'carol'])
    for (const { name, domain, type, fields, signature } of file) {
      const at = (field: string) => BigInt(byName(fields, field).value)
      const terms = { keystore: at('keystore'), nonce: at('nonce'), deadline: at('deadline') }
      const { registration } = await ownerKeys(name)
      expect(registrationSigner(vault, registration, terms, signature)).toBe(registration.owner)
      const typed = registrationMessage(vault, registration, terms)
      const { chainId, ...rest } = typed.domain as Record<string, unknown>
      expect([type, domain]).toEqual([typed.primaryType, { ...rest, chainId: String(chainId) }])
      expect(fields.map(({ name, type }) => ({ name, type }))).toEqual(typed.types.Register)
      const message = Object.entries(typed.message).map(([field, value]) => [
        field,
        value instanceof Uint8Array ? '0x' + toHex(value) : String(value),
      ])
      expect(fields.map((f) => [f.name, f.value])).toEqual(message)
    }
  })
})

describe('trees.json', () => {
  const names = ['keystore', 'state', 'approved'] as const
  const treeOf = (name: TreeName, log: WalletEvent[]) => {
    const t = Trees.of(log)
    return name === 'approved' ? t.asp : t[name]
  }
  const first = (name: TreeName, size: number) =>
    treeOf(name, logOf({ [name]: Array.from({ length: size }, (_, i) => String(i)) }))

  it('has the leaves of this package', () => {
    for (const e of trees.keystore.entries) {
      const [owner, nkh, auth] = [e.owner, e.nullifyingKeyHash, e.authDigest].map(BigInt)
      expect(keyLeaf({ owner, nkh, auth })).toBe(BigInt(e.leaf))
    }
    for (const e of trees.state.entries) {
      const leaf = stateLeaf({ cm: BigInt(e.commitment), time: BigInt(e.time) })
      expect(leaf).toBe(BigInt(e.leaf))
    }
    for (const e of trees.approved.entries) expect(H(BigInt(e.label))).toBe(BigInt(e.leaf))
  })

  it.each(names)('has the roots and paths of the %s tree', (name) => {
    const { maxDepth, entries, roots, paths } = trees[name]
    const depth = { keystore: DEPTH.keystore, state: DEPTH.state, approved: DEPTH.asp }[name]
    expect(Number(maxDepth)).toBe(depth)
    expect(roots.map((r) => Number(r.size))).toEqual([0, 1, 2, 3, 4, 5])
    for (const { size, root } of roots) {
      expect(rootOf(first(name, Number(size)))).toBe(BigInt(root))
    }
    expect(paths).toHaveLength(6)
    for (const p of paths) {
      const leaf = BigInt(entries[Number(p.position)].leaf)
      expect(merklePath(first(name, Number(p.size)), leaf, depth)).toEqual({
        index: Number(p.index),
        depth: Number(p.depth),
        siblings: p.siblings.map(BigInt),
      })
    }
  })

  it('has the root after an owner replaces their keys', async () => {
    const { replaced } = trees.keystore
    const { registration } = await deriveKeys(PHRASE, vault, { rotation: 1 })
    expect(registration.auth).toBe(BigInt(replaced.authDigest))
    expect(registration.nkh).toBe(BigInt(replaced.nullifyingKeyHash))
    expect(registration.owner).toBe(BigInt(replaced.owner))
    const log = logOf({ keystore: ['0', '1', '2'] })
    log.push({ kind: 'key', ...registration } as WalletEvent)
    const { keystore } = Trees.of(log)
    expect([String(keystore.size), rootOf(keystore)]).toEqual([
      replaced.size,
      BigInt(replaced.root),
    ])
    expect(keystore.leaves[Number(replaced.position)]).toBe(BigInt(replaced.leaf))
  })
})

describe('envelopes.json', () => {
  type Refused = { name: string; like: string; envelope: string; reason: string }
  const file = read<{
    info: string
    approverSeed: string
    envelopes: EnvelopeFile[]
    refused: Refused[]
  }>('envelopes')
  const at = (e: EnvelopeFile) => ({
    role: e.role,
    slot: Number(e.slot),
    commitment: BigInt(e.commitment),
  })
  const recipient = async (e: EnvelopeFile) => {
    if (e.role === 'asp')
      return { view: await viewingKem.deriveKeyPair(fromHex(bare(file.approverSeed))) }
    return ownerKeys(notes.owners.find((o) => o.pub === e.recipient)!.name)
  }
  /** What the wallet seals for each envelope. */
  const sealed = async (e: EnvelopeFile): Promise<Note> => {
    const { keys, note } = await walletNote(e.name.replace('_asp', ''))
    if (e.role !== 'asp') return note
    return { ...aspPayload(planDeposit(keys, note.value, 0n)), owner: 0n }
  }

  it('has envelopes that open to the notes of the wallet', async () => {
    expect(file.info).toBe('0x' + toHex(ENVELOPE_INFO))
    expect(file.envelopes).toHaveLength(8)
    for (const e of file.envelopes) {
      const wire = bare(e.envelope)
      expect(wire).toHaveLength(2 * ENVELOPE_SIZE)
      expect(ROLES[Number(e.roleId)]).toBe(e.role)
      const parts = envelopeParts(fromHex(wire))
      expect(toHex(parts.header)).toBe(bare(e.header))
      expect(bare(e.header)).toBe('0201' + bare(e.enc) + bare(e.nonce))
      expect(toHex(envelopeJob(vault, wire, at(e)).aad)).toBe(bare(e.associatedData))
      expect(toHex(keccak(fromHex(wire)))).toBe(bare(e.hash))
      const who = await recipient(e)
      const plain = await decryptEnvelope(vault, wire, who.view, at(e))
      expect(toHex(plain!)).toBe(bare(e.plaintext))
      expect(await open(vault, wire, who, at(e))).toEqual(await sealed(e))
    }
  })

  it('has envelopes that are refused', async () => {
    const reasons = []
    for (const { like, envelope, reason } of file.refused) {
      const e = byName(file.envelopes, like)
      const who = await recipient(e)
      expect(await rejection(() => open(vault, bare(envelope), who, at(e)))).toBe(reason)
      reasons.push(reason)
    }
    expect(new Set(reasons).size).toBe(5)
  })
})

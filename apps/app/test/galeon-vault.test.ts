// SPDX-License-Identifier: GPL-3.0-or-later
// The app's encoding against the exported ABI. The other side is viem, and the values are the
// vectors that the contract's author can run too.
import { readFileSync } from 'node:fs'
import abi from '@galeon/vault-abi/GaleonVault.json'
import { describe, expect, it } from 'vitest'
import { galeonVault, proofBytes, REASONS } from '../src/chain/galeon-vault.js'
import { hexAddress } from '../src/chain/rpc.js'
import { ConnectionError, withdrawTerms } from '../src/vault/vault.js'
import { type Log, answer, callOf, encodeCall, logOf, refuse } from './double/abi.js'

const packages = new URL('../../../packages/', import.meta.url)
const file = (path: string) => readFileSync(new URL(path, packages), 'utf8')
const vectors = <T>(name: string): T => JSON.parse(file(`wallet-core/test/vectors/${name}.json`))

type Terms = Record<string, string>
interface Call {
  readonly name: string
  readonly circuit: string
  readonly terms: Terms
  readonly signals: string[]
}
interface Points {
  readonly name: string
  readonly bytes: string
  readonly a: string[]
  readonly b: string[][]
  readonly c: string[]
}
const { calls } = vectors<{ calls: Call[] }>('signals')
const { proofs } = vectors<{ proofs: Points[] }>('proofs')

const bare = (hex: string) => hex.slice(2)
/** A proof as snarkjs and the prover give it, and as the vault takes it. */
function proofFor({ name, signals }: Call) {
  const { a, b, c, bytes } = proofs.find((p) => p.name === name)!
  const proof = { pi_a: [...a, '1'], pi_b: [...b, ['1', '0']], pi_c: [...c, '1'] }
  return { proof: { proof, publicSignals: signals }, bytes }
}
const word = (x: bigint | number) => x.toString(16).padStart(64, '0')

describe('a call', () => {
  it('is what the vault reads, for every deposit of the vectors', () => {
    const deposits = calls.filter((c) => c.circuit === 'deposit')
    expect(deposits.length).toBeGreaterThan(3)
    for (const call of deposits) {
      const { funder, feeRecipient, envelope, aspEnvelope } = call.terms
      const [commitment, value, fee, deadline] = ['commitment', 'value', 'fee', 'deadline'].map(
        (name) => BigInt(call.terms[name])
      )
      const { proof, bytes } = proofFor(call)
      const mine = galeonVault.encodeDeposit({
        ...{ funder: BigInt(funder), commitment, value, fee, deadline, proof },
        ...{ feeRecipient: BigInt(feeRecipient) },
        ...{ envelope: bare(envelope), aspEnvelope: bare(aspEnvelope) },
      })
      const terms = { funder, commitment, value, fee, feeRecipient, deadline }
      const record = { envelope, approvalsRecord: aspEnvelope }
      expect(mine).toBe(encodeCall('deposit', { terms, ...record, proof: bytes }))
    }
  })

  it('is what the vault reads, for every withdrawal of the vectors', () => {
    const withdrawals = calls.filter((c) => c.circuit === 'transact_1x1')
    expect(withdrawals.length).toBeGreaterThan(3)
    for (const call of withdrawals) {
      const { destination, amountOut, deadline } = call.terms
      const [envelope] = call.terms.envelopes as unknown as string[]
      const { proof, bytes } = proofFor(call)
      const [nullifier, commitment, state, keystore, approved] = call.signals.map(BigInt)
      const made = withdrawTerms({
        ...{ destination: BigInt(destination), amount: BigInt(amountOut) },
        ...{ deadline: BigInt(deadline), envelope: bare(envelope) },
      })
      const terms = {
        ...{ shape: 257n, destination, amountOut: BigInt(amountOut), fee: 0n },
        ...{ feeRecipient: hexAddress(0n), adapter: hexAddress(0n) },
        ...{ quoteId: '0x' + word(0), deadline: BigInt(deadline) },
      }
      const roots = { state, keystore, approved }
      const spent = { nullifier, commitment, roots }
      expect(galeonVault.encodeWithdraw({ ...made, proof })).toBe(
        encodeCall('withdraw', { ...spent, terms, envelopes: [envelope], proof: bytes })
      )
    }
  })

  it('has each term of a withdrawal in its place, also those that are zero for now', () => {
    const call = calls.find((c) => c.name === 'withdraw')!
    const { proof } = proofFor(call)
    const mine = galeonVault.encodeWithdraw({
      ...{ shape: [1, 5], destination: 1n, amountOut: 2n, fee: 3n, feeRecipient: 4n },
      ...{ adapter: 5n, quoteId: word(6), deadline: 7n, envelopes: ['08', '09'], proof },
    })
    const { terms, envelopes } = callOf(mine).args
    expect(terms).toEqual({
      ...{ shape: 261n, destination: hexAddress(1n), amountOut: 2n, fee: 3n },
      ...{ feeRecipient: hexAddress(4n), adapter: hexAddress(5n), quoteId: '0x' + word(6) },
      deadline: 7n,
    })
    expect(envelopes).toEqual(['0x08', '0x09'])
  })

  it('is what the vault reads, for every public return of the vectors', () => {
    const returns = calls.filter((c) => c.circuit === 'ragequit')
    expect(returns.length).toBeGreaterThan(1)
    for (const call of returns) {
      const [nullifier, ...rest] = call.signals.map(BigInt)
      const [commitment, keystoreRoot, owner, value, , label] = rest
      const { proof, bytes } = proofFor(call)
      const said = { commitment, keystoreRoot, value, label, fee: 0n, deadline: 1_800_003_600n }
      const mine = galeonVault.encodePublicReturn({
        ...{ nullifier, proof },
        terms: { ...said, owner, feeRecipient: 0n },
      })
      const terms = { ...said, owner: hexAddress(owner), feeRecipient: hexAddress(0n) }
      const signed = { signature: '0x', proof: bytes }
      expect(mine).toBe(encodeCall('publicReturn', { nullifier, terms, ...signed }))
    }
  })

  it('is what the vault reads, for every registration of the vectors', () => {
    interface Registration {
      readonly fields: { readonly name: string; readonly value: string }[]
      readonly signature: string
    }
    for (const { fields, signature } of vectors<Registration[]>('registrations')) {
      const at = Object.fromEntries(fields.map(({ name, value }) => [name, value]))
      const [nkh, auth] = [BigInt(at.nullifyingKeyHash), BigInt(at.authDigest)]
      const terms = { nonce: BigInt(at.nonce), deadline: BigInt(at.deadline) }
      const mine = galeonVault.encodeRegister({
        ...{ keystore: BigInt(at.keystore), ...terms, signature },
        keys: { owner: BigInt(at.owner), nkh, auth, pub: bare(at.viewingKey) },
      })
      const keys = { nullifyingKeyHash: nkh, authDigest: auth, viewingKey: at.viewingKey }
      expect(mine).toBe(encodeCall('register', { owner: at.owner, ...keys, ...terms, signature }))
    }
  })

  it('is what the vault reads, for approvals and for questions', () => {
    expect(galeonVault.encodeApprovals({ root: 7n, size: 3 })).toBe(
      encodeCall('publishApprovals', { root: 7n, size: 3n })
    )
    expect(galeonVault.summary.encode()).toBe(encodeCall('summary', {}))
    expect(galeonVault.release.encode()).toBe(encodeCall('release', {}))
    const owner = hexAddress(5n)
    expect(galeonVault.owner.encode(5n)).toBe(encodeCall('ownerRecord', { owner }))
    const names = Object.values(galeonVault.settings).map(({ encode }) => callOf(encode()).name)
    expect(names.sort()).toEqual([
      ...['approvalsEncryptionKey', 'configId', 'deploymentBlock', 'keystore', 'token', 'version'],
    ])
  })

  it('has every coordinate of the proof in its place', () => {
    for (const call of calls) {
      const { proof, bytes } = proofFor(call)
      expect('0x' + Buffer.from(proofBytes(proof)).toString('hex')).toBe(bytes)
    }
    const [{ a, b, c }] = proofs
    for (const x of ['-1', String(1n << 384n), 'x']) {
      const proof = { pi_a: [x, a[1]], pi_b: b, pi_c: c }
      expect(() => proofBytes({ proof, publicSignals: [] })).toThrow()
    }
  })
})

/** One log of each event in the ABI, and what the app makes of it. */
const AT = { owner: hexAddress(5n), fee: 0n, feeRecipient: hexAddress(0n) }
const KEY = 'ab'.repeat(32)
const EVENTS: [name: string, args: Record<string, unknown>, read: object | undefined][] = [
  [
    'NoteAdded',
    { leafIndex: 3n, commitment: 9n, timestamp: 1_800_000_000n, envelope: '0x0201ff' },
    { kind: 'note', leaf: 3, commitment: 9n, time: 1_800_000_000n, envelope: '0201ff' },
  ],
  [
    'Deposit',
    { ...AT, commitment: 9n, funder: hexAddress(7n), value: 75n, approvalsRecord: '0x02' },
    { kind: 'deposit', commitment: 9n, funder: 7n, value: 75n, aspEnvelope: '02' },
  ],
  [
    'Withdrawal',
    {
      ...{ ...AT, nullifiers: [4n], destination: hexAddress(8n), amountOut: 30n },
      ...{ adapter: hexAddress(0n), quoteId: '0x' + word(0) },
    },
    { kind: 'withdrawal', nullifiers: [4n], amountOut: 30n },
  ],
  [
    'PublicReturn',
    { ...AT, commitment: 9n, nullifier: 4n, value: 75n, label: 6n },
    { kind: 'exit', nullifier: 4n },
  ],
  [
    'KeysRegistered',
    {
      ...{ leafIndex: 0n, owner: AT.owner, nullifyingKeyHash: 1n, authDigest: 2n },
      ...{ viewingKey: '0x' + KEY, position: 0n },
    },
    { kind: 'keys', keys: { owner: 5n, nkh: 1n, auth: 2n, pub: KEY } },
  ],
  ['NullifierSpent', { nullifier: 4n, position: 0n, operation: 1 }, undefined],
  ['RootPublished', { tree: 2, root: 7n, size: 1n, timestamp: 1n }, undefined],
  // Changes of settings, roles and code. The app asks for what it needs instead.
  ['ApprovalsEncryptionKeyChanged', { oldKey: '0x' + KEY, newKey: '0x' + word(1) }, undefined],
  ['ApprovalsPublisherChanged', { oldPublisher: AT.owner, newPublisher: AT.owner }, undefined],
  ['CapChanged', { oldCap: 1n, newCap: 2n }, undefined],
  ['MaxDepositChanged', { oldMaxDeposit: 1n, newMaxDeposit: 2n }, undefined],
  ['CodeReleased', { oldRelease: 1n, newRelease: 2n, implementation: AT.owner }, undefined],
  ['SettingsAdminChanged', { oldAdmin: AT.owner, newAdmin: AT.owner }, undefined],
  ['SettingsAdminNamed', { admin: AT.owner, pendingAdmin: AT.owner }, undefined],
  ['UpgradeAdminChanged', { oldAdmin: AT.owner, newAdmin: AT.owner }, undefined],
  ['UpgradeAdminNamed', { admin: AT.owner, pendingAdmin: AT.owner }, undefined],
]
/** A topic that the app reads, for each event that has one. */
const WORDS: Record<string, number> = {
  ...{ NoteAdded: 1, Deposit: 1, PublicReturn: 2, KeysRegistered: 2 },
}
const place = { address: '', blockNumber: 1, blockHash: '', tx: '', index: 0 }
const read = (log: Log) => galeonVault.decodeLog({ ...place, ...log })

describe('an event', () => {
  it('is read for each one in the ABI', () => {
    const names = abi.filter((x) => x.type === 'event').map((x) => x.name)
    expect(EVENTS.map(([name]) => name).sort()).toEqual(names.sort())
    for (const [name, args, expected] of EVENTS) {
      expect(read(logOf(name, args)), name).toEqual(expected)
    }
  })

  it('is no answer when it is altered', () => {
    for (const [name, args, expected] of EVENTS.filter(([, , expected]) => expected)) {
      const { topics, data } = logOf(name, args)
      const bent: Log[] = [
        { topics: topics.slice(0, -1), data },
        { topics: [...topics, topics[0]], data },
        { topics, data: data + '00'.repeat(32) },
        { topics, data: data.slice(0, -2) },
      ]
      if (data !== '0x') bent.push({ topics, data: '0x' })
      for (const log of bent) expect(() => read(log), name).toThrow(ConnectionError)
      // One word of what it says is another.
      const at = WORDS[name]
      if (at) {
        const other = topics.with(at, '0x' + word(6))
        expect(read({ topics: other, data }), name).not.toEqual(expected)
      }
    }
    // An address has 20 bytes, and a leaf position is a small number.
    const [, deposit] = EVENTS.map(([name, args]) => logOf(name, args))
    const dirty = { ...deposit, topics: deposit.topics.with(2, '0x' + 'ff'.repeat(32)) }
    expect(() => read(dirty)).toThrow(ConnectionError)
    const [note] = EVENTS.map(([name, args]) => logOf(name, args))
    const far = { ...note, topics: note.topics.with(1, '0x' + 'ff'.repeat(32)) }
    expect(() => read(far)).toThrow(ConnectionError)
  })

  it('is passed over when it is not one of the vault', () => {
    expect(read({ topics: ['0x' + '12'.repeat(32)], data: '0x' })).toBeUndefined()
    expect(read({ topics: [], data: '0x' })).toBeUndefined()
  })
})

describe('an answer', () => {
  const tree = (root: bigint, size: bigint) => ({ root, size })
  const summary = answer('summary', {
    ...{ state: tree(1n, 2n), keystore: tree(3n, 4n), approved: tree(5n, 6n), spentCount: 7n },
    ...{ spentHash: '0x' + KEY, deliveredHash: '0x' + 'cd'.repeat(32) },
    ...{ paused: true, switchedOff: false },
  })
  const record = { registered: true, nullifyingKeyHash: 1n, authDigest: 2n, nonce: 3n }
  const owner = answer('ownerRecord', { ...record, viewingKey: '0x' + KEY })

  it('is read whole', () => {
    expect(galeonVault.summary.decode(summary)).toEqual({
      ...{ state: { root: 1n, size: 2 }, keystore: { root: 3n, size: 4 } },
      ...{ approved: { root: 5n, size: 6 }, spentCount: 7 },
      ...{ spentHash: KEY, deliveredHash: 'cd'.repeat(32) },
    })
    expect(galeonVault.owner.decode(owner)).toEqual({
      keys: { nkh: 1n, auth: 2n, pub: KEY },
      nonce: 3n,
    })
    // Without a registration, zeros are no keys.
    const nobody = answer('ownerRecord', { ...record, registered: false, viewingKey: '0x' + KEY })
    expect(galeonVault.owner.decode(nobody)).toEqual({ keys: undefined, nonce: 3n })
    const { settings } = galeonVault
    expect(settings.token.decode(answer('token', hexAddress(5n)))).toBe(5n)
    expect(settings.version.decode(answer('version', 1n))).toBe(1n)
    expect(galeonVault.release.decode(answer('release', 2n))).toBe(2n)
    expect(settings.configId.decode(answer('configId', '0x' + KEY))).toBe(KEY)
    expect(settings.deploymentBlock.decode(answer('deploymentBlock', 9n))).toBe(9)
  })

  it('is no answer when it is altered', () => {
    const { settings } = galeonVault
    for (const [decode, data] of [
      [galeonVault.summary.decode, summary],
      [galeonVault.owner.decode, owner],
      [settings.configId.decode, answer('configId', '0x' + KEY)],
    ] as const) {
      // A node gives `0x` for an address without a contract.
      for (const bent of ['0x', data.slice(0, -2), data.slice(0, -64), data + '00'.repeat(32)]) {
        expect(() => decode(bent)).toThrow(ConnectionError)
      }
    }
    const huge = '0x' + word(1) + 'ff'.repeat(32) + summary.slice(2 + 128)
    expect(() => galeonVault.summary.decode(huge)).toThrow(ConnectionError)
    const maybe = '0x' + word(2) + owner.slice(2 + 64)
    expect(() => galeonVault.owner.decode(maybe)).toThrow(ConnectionError)
  })
})

describe('a refusal', () => {
  /** The app does nothing special about these. A new error has to be added here or to `REASONS`. */
  const BY_NAME = `AdapterNotZero AmountTooLarge ApprovalPlacesFull ApprovedRootSizeMismatch
    CallerNotFunder CallerNotOwner CallerNotPublisher CapExceeded CommitmentAlreadyUsed
    CommitmentNotIssued DepositTooLarge FeeNotSigned FeeTooHigh InexactTransfer InvalidProof InvalidSignature
    KeystoreFull NotBelowFieldSize NotEnoughGas NothingApproved QuoteIdNotZero StateTreeFull
    TooManyApprovals TransferFailed UnsupportedShape WrongDestination WrongEnvelopeCount
    WrongEnvelopeLength WrongFeeRecipient WrongNonce ZeroContext ZeroValue ZeroViewingKey`
    .split(/\s+/)
    .sort()
  const errors = abi.filter((x) => x.type === 'error')
  const some = (type: string) =>
    type === 'address'
      ? hexAddress(5n)
      : type === 'bytes32'
        ? '0x' + KEY
        : type === 'uint8'
          ? 1
          : 5n

  it('has a reason for each error in the ABI', () => {
    const names = errors.map((x) => x.name)
    expect([...BY_NAME, ...Object.keys(REASONS)].sort()).toEqual(names.sort())
    for (const { name, inputs } of errors) {
      const args = Object.fromEntries(inputs.map((x) => [x.name, some(x.type)]))
      expect(galeonVault.reason(refuse(name!, args))).toBe(REASONS[name!] ?? name)
    }
  })

  it('has the reasons that make the wallet prove again, and the one that says it was spent', () => {
    const root = { root: 5n, retiredAt: 1n, tree: 1 }
    for (const name of ['ApprovedRootReplaced', 'StateRootExpired', 'UnknownRoot']) {
      expect(galeonVault.reason(refuse(name, root))).toBe('old root')
    }
    expect(galeonVault.reason(refuse('DeadlinePassed', { deadline: 1n }))).toBe('deadline')
    expect(galeonVault.reason(refuse('NullifierAlreadySpent', { nullifier: 1n }))).toBe('spent')
  })

  it('says so when it is not one of the vault', () => {
    const spent = refuse('NullifierAlreadySpent', { nullifier: 1n })
    for (const data of ['0x', '0x12', '0x12345678', spent.slice(0, -2), 'zz']) {
      expect(galeonVault.reason(data)).toBe('refused')
    }
  })
})

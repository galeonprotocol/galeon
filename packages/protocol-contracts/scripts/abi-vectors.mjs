// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-003
//
// Encodes sample values for every entry of the exported ABI with ethers and prints the hashes that
// test/VaultAbi.t.sol pins. With --check it compares them with the test instead. It also decodes each
// sample, which shows only that ethers can read the ABI. It does the same with the digest and signature of
// test/vectors/public-return-signature.json. This package doesn't depend on ethers, so pass its folder:
//   node scripts/abi-vectors.mjs [--check] <folder of ethers 6.13.5>
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const options = process.argv.slice(2)
const check = options.includes('--check')
const [folder, ...others] = options.filter((option) => option !== '--check')
if (!folder || others.length) throw new Error('Usage: abi-vectors.mjs [--check] <ethers folder>')

const load = createRequire(import.meta.url)
const { name: library, version } = load(resolve(folder, 'package.json'))
if (library !== 'ethers' || version !== '6.13.5') {
  throw new Error(`Expected ethers 6.13.5, found ${library} ${version}`)
}
const {
  HDNodeWallet,
  Interface,
  Mnemonic,
  TypedDataEncoder,
  concat,
  keccak256,
  toUtf8Bytes,
  wordlists,
} = load(resolve(folder))

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const abi = JSON.parse(read('../abi/GaleonVault.json'))
const vault = new Interface(abi)

const fill = (length, byte) => '0x' + byte.repeat(length)
const ZERO = fill(20, '00')
const FUNDER = fill(20, '33')
const FEE_RECIPIENT = fill(20, '44')
const DESTINATION = fill(20, '55')
const OWNER = '0xc9449b4d0cFe205F29b3FdeE5929449342fed03F'
const HASH_3 = fill(20, '66')
const KEY = fill(32, 'ab')
const CM = 1234567890123456789012345678901234567890n
const DEADLINE = 1800000000n
const MAX = 2n ** 256n - 1n
const word = (value) => '0x' + value.toString(16).padStart(64, '0')

const note = fill(314, '02')
const record = fill(314, 'a5')
const proof = fill(512, '07')
const signature = fill(65, '1b')

// Every value has its field's name, so a renamed or swapped field changes the bytes or fails.
const calls = {
  register: {
    owner: OWNER,
    nullifyingKeyHash: 1111n,
    authDigest: 2222n,
    viewingKey: KEY,
    nonce: 0n,
    deadline: DEADLINE,
    signature,
  },
  deposit: {
    terms: {
      funder: FUNDER,
      commitment: CM,
      value: 75000000n,
      fee: 10000n,
      feeRecipient: FEE_RECIPIENT,
      deadline: DEADLINE,
    },
    envelope: note,
    approvalsRecord: record,
    proof,
  },
  publishApprovals: { root: 77n, size: 2n },
  withdraw: {
    nullifier: 5n,
    commitment: 99n,
    roots: { state: 11n, keystore: 12n, approved: 13n },
    terms: {
      shape: 257n,
      destination: DESTINATION,
      amountOut: 30500000n,
      fee: 500000n,
      feeRecipient: FEE_RECIPIENT,
      adapter: ZERO,
      quoteId: word(0n),
      deadline: DEADLINE,
    },
    envelopes: [note],
    proof,
  },
  publicReturn: {
    nullifier: 7n,
    terms: {
      commitment: CM,
      keystoreRoot: 12n,
      owner: OWNER,
      value: 75000000n,
      label: 88n,
      fee: 10000n,
      feeRecipient: FEE_RECIPIENT,
      deadline: DEADLINE,
    },
    signature,
    proof,
  },
}

const summary = {
  state: { root: 11n, size: 3n },
  keystore: { root: 12n, size: 2n },
  approved: { root: 13n, size: 1n },
  spentCount: 4n,
  spentHash: word(21n),
  deliveredHash: word(22n),
  paused: false,
  switchedOff: false,
}
const ownerRecord = {
  registered: true,
  nullifyingKeyHash: 1111n,
  authDigest: 2222n,
  viewingKey: KEY,
  nonce: 1n,
}

// Arguments, then the answer.
const reads = {
  summary: [{}, summary],
  ownerRecord: [{ owner: OWNER }, ownerRecord],
  commitmentRecord: [{ commitment: CM }, { issued: true, fromDeposit: true, value: 75000000n }],
  isSpent: [{ nullifier: 5n }, true],
  rootRecord: [
    { tree: 2n, root: 77n },
    { known: true, retiredAt: DEADLINE },
  ],
  totalOwed: [{}, 75000000n],
  cap: [{}, 10000000000n],
  configId: [{}, KEY],
  version: [{}, 1n],
  keystore: [{}, FUNDER],
  token: [{}, FEE_RECIPIENT],
  adapter: [{}, ZERO],
  deploymentBlock: [{}, 123n],
  approvalsPublisher: [{}, OWNER],
  approvalsEncryptionKey: [{}, KEY],
  depositVerifier: [{}, FUNDER],
  withdrawalVerifier: [{}, FEE_RECIPIENT],
  publicReturnVerifier: [{}, DESTINATION],
  hash2: [{}, OWNER],
  hash3: [{}, HASH_3],
}
// Each later group has hashes of its own, so those of the entries before it never change.
const settingsReads = {
  maxDeposit: [{}, 5000000000n],
  settingsMax: [{}, 20000000000n],
  settingsAdmin: [{}, FUNDER],
  pendingSettingsAdmin: [{}, FEE_RECIPIENT],
  implementation: [{}, DESTINATION],
  release: [{}, 2n],
  upgradeAdmin: [{}, OWNER],
  pendingUpgradeAdmin: [{}, HASH_3],
}

const events = {
  NoteAdded: { leafIndex: 3n, commitment: CM, timestamp: DEADLINE, envelope: note },
  Deposit: {
    commitment: CM,
    funder: FUNDER,
    value: 75000000n,
    fee: 10000n,
    feeRecipient: FEE_RECIPIENT,
    approvalsRecord: record,
  },
  NullifierSpent: { nullifier: 5n, position: 1n, operation: 1n },
  Withdrawal: {
    nullifiers: [5n],
    destination: DESTINATION,
    amountOut: 30500000n,
    fee: 500000n,
    feeRecipient: FEE_RECIPIENT,
    adapter: ZERO,
    quoteId: word(0n),
  },
  PublicReturn: {
    commitment: CM,
    nullifier: 7n,
    owner: OWNER,
    value: 75000000n,
    label: 88n,
    fee: 10000n,
    feeRecipient: FEE_RECIPIENT,
  },
  KeysRegistered: {
    leafIndex: 2n,
    owner: OWNER,
    nullifyingKeyHash: 1111n,
    authDigest: 2222n,
    viewingKey: KEY,
    position: 2n,
  },
  RootPublished: { tree: 2n, root: 77n, size: 2n, timestamp: DEADLINE },
}
const settingsEvents = {
  CapChanged: { oldCap: 100n, newCap: 50n },
  MaxDepositChanged: { oldMaxDeposit: 60n, newMaxDeposit: 40n },
  ApprovalsPublisherChanged: { oldPublisher: FUNDER, newPublisher: OWNER },
  ApprovalsEncryptionKeyChanged: { oldKey: word(21n), newKey: KEY },
  SettingsAdminNamed: { admin: FUNDER, pendingAdmin: FEE_RECIPIENT },
  SettingsAdminChanged: { oldAdmin: FUNDER, newAdmin: FEE_RECIPIENT },
  UpgradeAdminNamed: { admin: OWNER, pendingAdmin: HASH_3 },
  UpgradeAdminChanged: { oldAdmin: OWNER, newAdmin: HASH_3 },
  CodeReleased: { oldRelease: 1n, newRelease: 2n, implementation: DESTINATION },
}

const errors = {
  UnknownRoot: { tree: 1n, root: 12n },
  StateRootExpired: { root: 11n, retiredAt: DEADLINE },
  ApprovedRootReplaced: { root: 13n },
  DeadlinePassed: { deadline: DEADLINE },
  NothingApproved: {},
  NotEnoughGas: {},
  NullifierAlreadySpent: { nullifier: 5n },
  CommitmentAlreadyUsed: { commitment: 99n },
  OwnerAlreadyRegistered: { owner: OWNER },
  CapExceeded: { value: 100n, room: 50n },
  StateTreeFull: {},
  KeystoreFull: {},
  ApprovalPlacesFull: {},
  TooManyApprovals: { size: 262145n },
  InvalidProof: {},
  NotBelowFieldSize: { value: MAX },
  AmountTooLarge: { amount: 2n ** 128n },
  ZeroContext: {},
  ZeroValue: {},
  ZeroViewingKey: {},
  UnsupportedShape: { shape: 513n },
  WrongEnvelopeCount: { count: 2n },
  WrongEnvelopeLength: { length: 313n },
  FeeTooHigh: { fee: 10000n },
  WrongFeeRecipient: { feeRecipient: FEE_RECIPIENT },
  WrongDestination: { destination: DESTINATION },
  AdapterNotZero: { adapter: FUNDER },
  QuoteIdNotZero: { quoteId: KEY },
  InvalidSignature: {},
  WrongNonce: { nonce: 1n, expected: 0n },
  CallerNotFunder: { caller: FUNDER },
  CallerNotOwner: { caller: FUNDER },
  FeeNotSigned: { fee: 10000n },
  CallerNotPublisher: { caller: FUNDER },
  ApprovedRootSizeMismatch: { root: 77n, size: 0n },
  CommitmentNotIssued: { commitment: 99n },
  TransferFailed: {},
  InexactTransfer: { account: FUNDER, expected: 100n, actual: 99n },
}
const settingsErrors = { DepositTooLarge: { value: 100n, maxDeposit: 50n } }
const allReads = { ...reads, ...settingsReads }
const allEvents = { ...events, ...settingsEvents }
const allErrors = { ...errors, ...settingsErrors }

const entry = (type, name) => abi.find((e) => e.type === type && e.name === name)
// Puts named values in the ABI's order.
const ordered = (fields, values, name) => {
  assert.deepEqual(Object.keys(values).sort(), fields.map((f) => f.name).sort(), name)
  return fields.map((f) =>
    f.components ? ordered(f.components, values[f.name], `${name}.${f.name}`) : values[f.name]
  )
}
const plain = (value) =>
  Array.isArray(value) ? value.map(plain) : typeof value === 'string' ? value.toLowerCase() : value
const same = (decoded, values, name) =>
  assert.deepEqual(plain(decoded.toArray(true)), plain(values), name)
const names = (type, view) =>
  abi
    .filter(
      (e) => e.type === type && (view === undefined || (e.stateMutability === 'view') === view)
    )
    .map((e) => e.name)
    .sort()

// Every entry has a sample, and no two functions, events or errors share a selector or topic.
assert.deepEqual(Object.keys(calls).sort(), names('function', false))
assert.deepEqual(Object.keys(allReads).sort(), names('function', true))
assert.deepEqual(Object.keys(allEvents).sort(), names('event'))
assert.deepEqual(Object.keys(allErrors).sort(), names('error'))
const selectors = names('function').map((name) => vault.getFunction(name).selector)
const topics = names('event').map((name) => vault.getEvent(name).topicHash)
const codes = names('error').map((name) => vault.getError(name).selector)
for (const ids of [selectors, topics, codes]) assert.equal(new Set(ids).size, ids.length)

const hashes = {}
// The same text that the compiler's artifact starts with.
hashes.ABI = keccak256(toUtf8Bytes('{"abi":' + JSON.stringify(abi)))

const encodeCall = (name, named) => {
  const values = ordered(entry('function', name).inputs, named, name)
  const data = vault.encodeFunctionData(name, values)
  same(vault.decodeFunctionData(name, data), values, name)
  return data
}
const encodeAnswer = (name, named) => {
  const [output] = entry('function', name).outputs
  const values = [output.components ? ordered(output.components, named, name) : named]
  const data = vault.encodeFunctionResult(name, values)
  same(vault.decodeFunctionResult(name, data), values, name)
  return data
}
const constants = {
  register: 'REGISTER',
  deposit: 'DEPOSIT',
  publishApprovals: 'PUBLISH',
  withdraw: 'WITHDRAW',
  publicReturn: 'PUBLIC_RETURN',
}
const sizes = {}
for (const [name, named] of Object.entries(calls)) {
  const data = encodeCall(name, named)
  hashes[constants[name]] = keccak256(data)
  sizes[constants[name]] = (data.length - 2) / 2
}
for (const [prefix, group] of [
  ['', reads],
  ['SETTINGS_', settingsReads],
]) {
  const entries = Object.entries(group)
  hashes[prefix + 'READ_CALLS'] = keccak256(
    concat(entries.map(([name, [named]]) => encodeCall(name, named)))
  )
  hashes[prefix + 'READ_ANSWERS'] = keccak256(
    concat(entries.map(([name, [, answer]]) => encodeAnswer(name, answer)))
  )
}

const encodeLog = ([name, named]) => {
  const values = ordered(entry('event', name).inputs, named, name)
  const log = vault.encodeEventLog(name, values)
  same(vault.decodeEventLog(name, log.data, log.topics), values, name)
  // The topic count shows where the topics end. Without it, moving a field changes no byte.
  return concat([word(BigInt(log.topics.length)), ...log.topics, log.data])
}
hashes.EVENTS = keccak256(concat(Object.entries(events).map(encodeLog)))
hashes.SETTINGS_EVENTS = keccak256(concat(Object.entries(settingsEvents).map(encodeLog)))

const encodeError = ([name, named]) => {
  const values = ordered(entry('error', name).inputs, named, name)
  const data = vault.encodeErrorResult(name, values)
  same(vault.decodeErrorResult(name, data), values, name)
  return data
}
hashes.ERRORS = keccak256(concat(Object.entries(errors).map(encodeError)))
hashes.SETTINGS_ERRORS = keccak256(concat(Object.entries(settingsErrors).map(encodeError)))

// The example of a signed public return, made again from its phrase and its fields.
const example = JSON.parse(read('../test/vectors/public-return-signature.json'))
const { phrase, path, address } = example.signer
const owner = HDNodeWallet.fromMnemonic(Mnemonic.fromPhrase(phrase, '', wordlists.es), path)
assert.equal(owner.address, address)
const { domain, message, primaryType, types } = example.typedData
const { EIP712Domain, ...messageTypes } = types // ethers makes the type of the domain itself
const encoder = TypedDataEncoder.from(messageTypes)
assert.equal(encoder.primaryType, primaryType)
assert.equal(encoder.encodeType(primaryType), example.type)
assert.deepEqual(TypedDataEncoder.getPayload(domain, messageTypes, message).types, types)
const signed = {
  digest: TypedDataEncoder.hash(domain, messageTypes, message),
  signature: await owner.signTypedData(domain, messageTypes, message),
}

if (check) {
  const test = read('../test/VaultAbi.t.sol')
  const pinned = Object.fromEntries(
    Object.keys(hashes).map((name) => [
      name,
      test.match(new RegExp(`bytes32 constant ${name} =\\s*(0x[0-9a-f]{64});`))?.[1],
    ])
  )
  assert.deepEqual(pinned, hashes, 'The hashes in test/VaultAbi.t.sol differ from the exported ABI')
  console.log('Hashes in the test checked:', Object.keys(hashes).length)
  assert.deepEqual({ digest: example.digest, signature: example.signature }, signed)
  console.log('Example of a signed public return checked')
} else {
  for (const [name, value] of Object.entries(signed)) console.log(name.padEnd(21), value)
  for (const [name, hash] of Object.entries(hashes)) {
    console.log(name.padEnd(21), hash, sizes[name] ? `${sizes[name]} bytes` : '')
  }
}
console.log(
  'Encoded and decoded:',
  `${selectors.length} functions, ${topics.length} events, ${codes.length} errors`
)

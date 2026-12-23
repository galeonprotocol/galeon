// SPDX-License-Identifier: GPL-3.0-or-later
// Writes calls.json with Foundry's `cast`, which shares no code with this package. It follows
// the formats as written down, and takes nothing from src/.
//   node test/vectors/calls.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const env = { ...process.env, FOUNDRY_DISABLE_NIGHTLY_WARNING: '1' }
const cast = (...args) => execFileSync('cast', args, { encoding: 'utf8', env }).trim()
const r = 52435875175126190479447740508185965837690552500527637822603658699938581184513n
const word = (x) => '0x' + BigInt(x).toString(16).padStart(64, '0')
const keccakWords = (tag, ...words) =>
  cast('keccak', cast('concat-hex', cast('keccak', tag), ...words.map(word)))

const vault = {
  chain: '84532',
  vault: '0x1111111111111111111111111111111111111111',
  token: '0x2222222222222222222222222222222222222222',
  version: '1',
  configId: cast('keccak', 'a test configuration'),
}
const V = [vault.chain, vault.vault, vault.configId]
const envelope = (byte) => '0x' + byte.repeat(314)
const deliveries = (...envelopes) =>
  keccakWords('Galeon/deliveries/1', ...envelopes.map((e) => cast('keccak', e)))
const commitment = '1234567890123456789012345678901234567890'

const deposit = {
  funder: '0x3333333333333333333333333333333333333333',
  commitment,
  value: '75000000',
  fee: '10000',
  feeRecipient: '0x4444444444444444444444444444444444444444',
  deadline: '1800000000',
  envelope: envelope('02'),
  aspEnvelope: envelope('a5'),
}
const nonce = keccakWords(
  'Galeon/deposit/1',
  ...V,
  deposit.funder,
  deposit.commitment,
  deposit.value,
  deposit.fee,
  deposit.feeRecipient,
  deposit.deadline,
  deliveries(deposit.envelope, deposit.aspEnvelope)
)

const withdrawal = (change) => {
  const t = {
    shape: [1, 1],
    destination: '0x5555555555555555555555555555555555555555',
    amountOut: '30500000',
    fee: '0',
    feeRecipient: '0x0',
    adapter: '0x0',
    quoteId: word(0),
    deadline: '1800000000',
    envelopes: [envelope('02')],
    ...change,
  }
  const hash = keccakWords(
    'Galeon/transact/1',
    ...V,
    256 * t.shape[0] + t.shape[1],
    t.destination,
    t.amountOut,
    t.fee,
    t.feeRecipient,
    t.adapter,
    t.quoteId,
    t.deadline,
    deliveries(...t.envelopes)
  )
  return { terms: t, hash, context: String(BigInt(hash) % r) }
}

const nullifiers = ['5', '7', String(r - 1n)]
const spent = nullifiers.reduce((h, x) => keccakWords('Galeon/spent/1', h, x), '0x0')
const outputs = [
  { leaf: 0, cm: commitment, envelope: envelope('02') },
  { leaf: 1, cm: '99', envelope: envelope('03') },
]
const delivered = outputs.reduce(
  (h, o) => keccakWords('Galeon/delivered/1', h, o.leaf, o.cm, cast('keccak', o.envelope)),
  '0x0'
)

// A signer for this file only.
const key = cast('keccak', 'a test signer')
const names = 'configId keystore owner nullifyingKeyHash authDigest viewingKey nonce deadline'
const kinds = 'bytes32 address address uint256 uint256 bytes32 uint256 uint256'.split(' ')
const message = {
  configId: vault.configId,
  keystore: '0x6666666666666666666666666666666666666666',
  owner: cast('wallet', 'address', key),
  nullifyingKeyHash: '1111',
  authDigest: '2222',
  viewingKey: '0x' + 'ab'.repeat(32),
  nonce: '0',
  deadline: '1800000000',
}
const typed = {
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    Register: names.split(' ').map((name, i) => ({ name, type: kinds[i] })),
  },
  primaryType: 'Register',
  domain: {
    name: 'Galeon',
    version: '1',
    chainId: Number(vault.chain),
    verifyingContract: vault.vault,
  },
  message,
}
const folder = mkdtempSync(join(tmpdir(), 'vectors-'))
writeFileSync(join(folder, 'typed.json'), JSON.stringify(typed))
const file = join(folder, 'typed.json')
const signature = cast('wallet', 'sign', '--private-key', key, '--data', '--from-file', file)
rmSync(folder, { recursive: true })

const out = {
  vault,
  deposit: { terms: deposit, nonce, context: String(BigInt(nonce) % r) },
  withdrawals: [
    withdrawal({}),
    withdrawal({
      shape: [2, 5],
      fee: '500000',
      feeRecipient: deposit.feeRecipient,
      adapter: '0x7777777777777777777777777777777777777777',
      quoteId: cast('keccak', 'a quote'),
      envelopes: ['02', '03', '04', '05', '06'].map(envelope),
    }),
  ],
  spent: { nullifiers, running: spent },
  delivered: { outputs, running: delivered },
  register: { message, signature },
}
writeFileSync(join(import.meta.dirname, 'calls.json'), JSON.stringify(out, null, 2) + '\n')

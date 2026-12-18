// SPDX-License-Identifier: GPL-3.0-or-later
// Synthetic public records and wallet-built witnesses. No private data in log records.
import { randomBytes } from 'node:crypto'
import { generateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/spanish.js'
import {
  profile as p,
  ref,
  keys,
  leaves,
  unique,
  hex,
  context,
  depositId,
  same,
} from './public.mjs'
import { H, check, commitment, pre } from './field.mjs'
import { seal, open, kem, none } from './envelope.mjs'
import { grantSecret, identity } from './identity.mjs'
import { prove, transact } from './prove.mjs'

const random = () => hex(randomBytes(32))
const unit = 1_000_000n
function emit(log, kind, fields, outputs) {
  const height = p.birthday + log.length,
    time = 1800000000n + BigInt(height)
  const entry = {
    kind,
    profile: p,
    height,
    time,
    tx: random(),
    index: 0,
    blockHash: random(),
    final: true,
    ...fields,
  }
  if (outputs)
    entry.outputs = outputs.map((n, i) => ({
      cm: commitment(n),
      time,
      leaf: leaves(log).length + i,
    }))
  log.push(entry)
  return entry
}
function deliver(log, n, role, slot) {
  const k = unique(
    keys(log).filter((k) => k.owner === n.owner),
    'unregistered'
  )
  return seal(n, role, slot, commitment(n), k.pub)
}
export async function deposit(log, w, asp, value, counter, receipt, send = deliver) {
  const source = receipt ? ref(receipt) : none
  const n = {
    owner: w.owner,
    secret: w.secret('SELF', counter),
    token: p.token,
    value,
    source,
    parent: 0n,
  }
  n.origin = pre(n)
  const secret = w.secret('DEPOSIT', counter)
  n.label = H(n.origin, secret)
  const cm = commitment(n)
  n.id = depositId(cm)
  check(!leaves(log).some((o) => o.cm === cm), 'counter reused')
  const payload = { ...n, secret, parent: H(w.owner, n.secret) }
  const cipher = await seal(payload, 'asp', 0, cm, asp.pub)
  const opened = await open(cipher, asp, 'asp', 0, cm)
  check(same(opened.source, source), 'ASP source')
  const funder = receipt?.to ?? w.owner
  const data = {
    cm,
    funder,
    value,
    token: p.token,
    fee: 0n,
    deadline: 1900000000n,
    processor: p.processor,
    wires: [await send(log, n, 'deposit', 0)],
    asp: cipher,
  }
  const zk = await prove('deposit', {
    tokenId: p.token,
    value,
    noteAddressHash: H(w.owner, n.secret),
    depositSecret: secret,
    context: context('deposit', data),
  })
  emit(
    log,
    'deposit',
    { data, zk, credit: { from: funder, to: p.vault, token: p.token, amount: value } },
    [n]
  )
  emit(log, 'admit', { leaf: H(opened.label) })
  return n
}
export async function spend(log, w, input, payouts, to = 0n, send = deliver) {
  const nf = H(w.nk, commitment(input))
  const outputs = payouts.map(([recipient, value], i) => {
    const self = recipient.owner === w.owner
    const secret =
      !self && payouts.length === 5 ? grantSecret(w, 0, i, 1, i) : w.secret('NOTE', nf, i)
    return {
      ...input,
      owner: recipient.owner,
      value,
      secret,
      parent: self ? commitment(input) : 0n,
      source: self ? input.source : none,
    }
  })
  const wires = await Promise.all(outputs.map((n, i) => send(log, n, 'transfer', i)))
  const gross = input.value - outputs.reduce((sum, n) => sum + n.value, 0n)
  const fee = gross ? 1000n : 0n
  const data = {
    to,
    gross,
    fee,
    feeTo: p.feeTo,
    adapter: p.adapter,
    processor: p.processor,
    quote: random(),
    wires,
  }
  const kind = outputs.length === 1 ? 'v2_1x1' : 'v2_1x5'
  const zk = await transact(log, w, input, outputs, kind, data)
  const transfer = { from: p.adapter, token: p.token, to, amount: gross - fee }
  const paid = gross ? [transfer, { ...transfer, to: p.feeTo, amount: fee }] : []
  emit(log, kind, { nf, data, paid, zk }, outputs)
  return outputs
}
export async function scenario(phrase) {
  const log = [],
    w = await identity(phrase)
  const asp = { view: await kem.generateKeyPair() }
  asp.pub = hex(await kem.serializePublicKey(asp.view.publicKey))
  const others = await Promise.all(
    Array.from({ length: 6 }, () => identity(generateMnemonic(wordlist)))
  )
  const [ngo, a, b, c, d, forward] = others
  for (const person of [w, ...others]) emit(log, 'key', person.registration)
  const own = []
  for (let i = 0; i < 2; i++) {
    const receipt = emit(log, 'receipt', {
      from: 501n,
      to: 600n + BigInt(i),
      token: p.token,
      amount: unit,
    })
    own.push(await deposit(log, w, asp, unit, i, receipt))
  }
  const [first] = await spend(log, w, own[0], [[w, 600000n]], 701n)
  const rotated = await identity(phrase, 0, 1)
  emit(log, 'key', rotated.registration)
  const [last] = await spend(log, rotated, first, [[rotated, 400000n]], 702n)
  const treasury = await deposit(log, ngo, asp, 5n * unit, 0)
  const grants = await spend(
    log,
    ngo,
    treasury,
    [a, b, c, d, ngo].map((x) => [x, unit])
  )
  const [sent] = await spend(log, a, grants[0], [[forward, unit]])
  await spend(log, forward, sent, [[forward, 500000n]], 703n)
  await spend(log, b, grants[1], [[b, 0n]], 704n)
  return { log, asp, rotated, original: [...own, first, last], others, grants, sent }
}

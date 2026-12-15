// SPDX-License-Identifier: GPL-3.0-or-later
// Independent consumer. No wallet, secret derivation, witness builder or proving key.
import { groth16 } from 'snarkjs'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { H, field, check, proofCurve, decimalDigits } from './field.mjs'
import {
  profile as p,
  row,
  ref,
  consent,
  address,
  raw,
  unique,
  same,
  spends,
  operations,
  depositId,
} from './public.mjs'
import { trees, validateHistory } from './history.mjs'

function exact(obj, fields) {
  check(obj && same(Object.keys(obj).sort(), fields.split(' ').sort()), 'unexpected export field')
}
function vector(x, size, validate) {
  check(Array.isArray(x) && x.length === size && Object.keys(x).length === size, 'proof structure')
  x.forEach(validate)
}
function unpack(zk, size) {
  exact(zk, 'proof publicSignals')
  const { proof: q, publicSignals: s } = zk
  exact(q, 'pi_a pi_b pi_c protocol curve')
  check(q.protocol === 'groth16' && q.curve === proofCurve, 'proof type')
  const decimal = (x) =>
    check(
      typeof x === 'string' && x.length <= decimalDigits && /^(0|[1-9][0-9]*)$/.test(x),
      'proof integer'
    )
  vector(q.pi_a, 3, decimal)
  vector(q.pi_b, 3, (pair) => vector(pair, 2, decimal))
  vector(q.pi_c, 3, decimal)
  vector(s, size, decimal)
  return s.map((x) => field(BigInt(x)))
}
async function verifyProof(vk, zk) {
  const signals = unpack(zk, vk.nPublic)
  check(await groth16.verify(vk, zk.publicSignals, zk.proof), 'invalid proof')
  return signals
}
function canonicalEvent(log, reference) {
  return unique(
    log.filter((e) => same(row(e), reference)),
    'orphaned reference'
  )
}
export async function verifyLog(log, vk) {
  validateHistory(log)
  for (const e of operations(log)) await verifyProof(vk[e.kind], e.zk)
}
function funding(log, body, dep) {
  const r = canonicalEvent(log, body.receipt)
  check(
    r.kind === 'receipt' &&
      r.height < dep.height &&
      r.token === p.token &&
      r.to === dep.credit.from &&
      r.amount === dep.credit.amount,
    'source'
  )
  const incoming = log.filter((e) => e.kind === 'receipt' && e.to === r.to && e.token === p.token)
  const debits = log.filter((e) => e.kind === 'deposit' && e.credit.from === r.to)
  check(incoming.length === 1 && debits.length === 1, 'ambiguous attribution')
  check(same(ref(r), body.claim.source), 'source')
  check(body.claim.sender === r.from && body.claim.funder === r.to, 'funder')
}
function checkConsent(body, signature, request) {
  check(body.audience === request.audience && body.challenge === request.challenge, 'challenge')
  check(body.expiry === request.expiry && request.now < body.expiry, 'expired')
  check(typeof signature === 'string' && /^[0-9a-f]{130}$/.test(signature), 'signature')
  const sig = raw(signature),
    msg = consent(body)
  const pub = secp256k1.recoverPublicKey(sig, msg, { prehash: false })
  check(
    address(pub) === body.owner && secp256k1.verify(sig.subarray(1), msg, pub, { prehash: false }),
    'signer'
  )
}
async function link(log, vk, step, body) {
  exact(step, 'at zk opening')
  const e = canonicalEvent(log, step.at)
  check(e.kind === 'v2_1x1' && same(e.zk, step.zk), 'withdrawal proof')
  await verifyProof(vk[e.kind], step.zk)
  const [nf, cm, root, owner, value, token, label] = await verifyProof(vk.ragequit, step.opening)
  check(nf === e.nf && spends(log).filter((x) => x.nf === nf).length === 1, 'nullifier')
  check(owner === body.owner && token === p.token && label === body.label, 'opening')
  check(
    log.some((x, i) => x.kind === 'key' && trees(log.slice(0, i + 1)).ks.root === root),
    'unknown root'
  )
  return { e, cm, value }
}
function settlement(last, claim) {
  check(same(row(last), claim.withdrawal), 'withdrawal')
  check(claim.token === p.token, 'asset')
  check(last.paid[0].to === claim.recipient, 'recipient')
  check(
    last.paid[0].amount === claim.net &&
      last.paid[1].amount === claim.fee &&
      last.data.gross === claim.gross,
    'amount'
  )
}

// The caller supplies a fresh challenge and the exact claim being checked.
// All chain facts come from its own finalized log, never a wallet snapshot.
export async function verify(pkg, log, vk, request) {
  exact(pkg, 'body signature')
  const b = pkg.body
  exact(b, 'owner label origin id deposit receipt steps claim audience challenge expiry')
  exact(b.claim, 'withdrawal source sender funder token recipient gross net fee')
  validateHistory(log)
  const dep = canonicalEvent(log, b.deposit.at)
  check(dep.kind === 'deposit' && same(b.deposit, { at: row(dep), zk: dep.zk }), 'deposit proof')
  await verifyProof(vk.deposit, dep.zk)
  const base = H(b.origin, b.label)
  check(base === dep.outputs[0].cm && b.id === depositId(base), 'deposit opening')
  check(Array.isArray(b.steps) && b.steps.length <= log.length, 'history')
  if (!b.steps.length) return 'unsupported'
  let previous = dep,
    expected = base,
    amount = dep.credit.amount
  const seen = new Set()
  for (const step of b.steps) {
    const { e, cm, value } = await link(log, vk, step, b)
    check(!seen.has(e.nf), 'duplicate attribution')
    seen.add(e.nf)
    if (e.height <= previous.height || cm !== expected || !e.data.gross) return 'unsupported'
    check(value === amount && value >= e.data.gross, 'value chain')
    amount -= e.data.gross
    previous = e
    expected = e.outputs[0].cm
  }
  if (!b.receipt) return 'unsupported'
  funding(log, b, dep)
  settlement(previous, b.claim)
  check(same(b.claim, request.claim), 'requested claim')
  checkConsent(b, pkg.signature, request)
  return 'verified'
}

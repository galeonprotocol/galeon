// SPDX-License-Identifier: GPL-3.0-or-later
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { generateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/spanish.js'
import { vkeys } from './pins.mjs'
import { check } from './field.mjs'
import { same, hex, spends, row, ref, digest, profile } from './public.mjs'
import { verify, verifyLog } from './verifier.mjs'

const start = performance.now()
let failures = 0,
  passes = 0
function result(name, ok, why = '') {
  if (ok) passes++
  else failures++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (why ? ' ' + why : ''))
}
async function test(name, expected, fn) {
  let got
  try {
    got = await fn()
  } catch (e) {
    got = 'reject ' + e.message
  }
  result(name, got === expected, got === expected ? '' : 'got ' + got + ', expected ' + expected)
}
function device(input) {
  return new Promise((resolve, reject) => {
    const child = fork(new URL('device.mjs', import.meta.url), [], { serialization: 'advanced' })
    let data
    child.once('message', (value) => {
      data = value
    })
    child.once('error', reject)
    child.once('exit', (code) =>
      code === 0 && data ? resolve(data) : reject(new Error('wallet process failed'))
    )
    child.send(input)
  })
}
function inspect({ log, state, checkpoint }) {
  const [a, b, c, d] = state.rows
  const receipts = log.filter((e) => e.kind === 'receipt')
  const [x, y] = spends(log)
  result(
    'equal receipts, separate deposits',
    receipts.length === 2 &&
      a.value === 1000000n &&
      b.value === a.value &&
      a.cm !== b.cm &&
      a.label !== b.label &&
      !same(a.source, b.source) &&
      receipts.every((r, i) => same(ref(r), state.rows[i].source) && r.amount === a.value) &&
      [a, b].every((n) => log.some((e) => e.kind === 'deposit' && e.data.cm === n.cm))
  )
  result(
    'successive partial withdrawals',
    x.nf === a.nf &&
      y.nf === c.nf &&
      a.spent &&
      c.spent &&
      x.outputs[0].cm === c.cm &&
      y.outputs[0].cm === d.cm &&
      c.parent === a.cm &&
      d.parent === c.cm &&
      c.value === 600000n &&
      d.value === 400000n &&
      !b.spent &&
      !d.spent &&
      state.balance === 1400000n
  )
  result('rotation and spent set', state.rotation === 1 && checkpoint.count === spends(log).length)
}
async function negatives(data, request) {
  const { log, second } = data
  const cases = [
    [
      'wrong withdrawal',
      'withdrawal',
      (b) => {
        b.claim.withdrawal = b.steps[0].at
      },
    ],
    [
      'wrong source',
      'source',
      (b) => {
        b.receipt = row(log.filter((e) => e.kind === 'receipt')[1])
      },
    ],
    [
      'wrong funder',
      'funder',
      (b) => {
        b.claim.funder++
      },
    ],
    [
      'wrong asset',
      'asset',
      (b) => {
        b.claim.token++
      },
    ],
    [
      'wrong amount',
      'amount',
      (b) => {
        b.claim.net++
      },
    ],
    [
      'wrong recipient',
      'recipient',
      (b) => {
        b.claim.recipient++
      },
    ],
    [
      'missing source',
      'unsupported',
      (b) => {
        b.receipt = null
      },
    ],
    [
      'missing change history',
      'unsupported',
      (b) => {
        b.steps.shift()
      },
    ],
    [
      'duplicate attribution',
      'duplicate attribution',
      (b) => {
        b.steps.push(b.steps[1])
      },
    ],
    [
      'secret leakage',
      'unexpected export field',
      (b) => {
        b.steps[0].secret = 'synthetic marker'
      },
    ],
    [
      'wrong deposit opening',
      'deposit opening',
      (b) => {
        b.origin++
      },
    ],
    [
      'altered opening proof',
      'invalid proof',
      (b) => {
        b.steps[1].opening.proof = b.steps[0].opening.proof
      },
    ],
    [
      'orphaned reference',
      'orphaned reference',
      (b) => {
        b.steps[0].at.blockHash = digest('orphan')
      },
    ],
  ]
  for (const [name, why, mutate] of cases) {
    const pkg = structuredClone(second)
    mutate(pkg.body)
    await test(name, why === 'unsupported' ? why : 'reject ' + why, () =>
      verify(pkg, log, vkeys, request)
    )
  }
  await test('expired challenge', 'reject expired', () =>
    verify(second, log, vkeys, { ...request, now: request.expiry })
  )
  await test('wrong audience', 'reject challenge', () =>
    verify(second, log, vkeys, { ...request, audience: 'elsewhere' })
  )
  await test('wrong challenge', 'reject challenge', () =>
    verify(second, log, vkeys, { ...request, challenge: 'new' })
  )
  const badSig = { ...second, signature: data.first.signature }
  await test('wrong consent', 'reject signer', () => verify(badSig, log, vkeys, request))
}
async function logCases(data, request) {
  const { log, second } = data
  for (const kind of ['deposit', 'v2_1x1']) {
    const copy = structuredClone(log)
    const [x, y] = copy.filter((e) => e.kind === kind)
    x.zk.proof = y.zk.proof
    await test('altered ' + kind + ' proof', 'reject invalid proof', () => verifyLog(copy, vkeys))
  }
  const wrongCredit = structuredClone(log)
  wrongCredit.find((e) => e.kind === 'deposit').credit.amount++
  await test('wrong credit', 'reject funding', () => verify(second, wrongCredit, vkeys, request))
  const cases = [
    [
      'unfinalized spend',
      'noncanonical event',
      (e) => {
        e.final = false
      },
    ],
    [
      'incorrect adapter payment',
      'settlement',
      (e) => {
        e.paid[0].amount++
      },
    ],
    [
      'incorrect fee transfer',
      'settlement',
      (e) => {
        e.paid[1].amount++
      },
    ],
    [
      'wrong root',
      'public signals',
      (e) => {
        e.zk.publicSignals[3] = '1'
      },
    ],
    [
      'missing envelope',
      'output count',
      (e) => {
        e.data.wires.pop()
      },
    ],
    [
      'context substitution',
      'public signals',
      (e) => {
        e.data.wires[0] = spends(log)[1].data.wires[0]
      },
    ],
  ]
  for (const [name, why, mutate] of cases) {
    const copy = structuredClone(log)
    mutate(spends(copy)[0])
    await test(name, 'reject ' + why, () => verify(second, copy, vkeys, request))
  }
}
async function grants(data, request) {
  const { log, grants: g } = data
  const { directPkg, forwardedPkg, sibling } = g
  result(
    'wallet refuses direct and forwarded grants',
    g.direct === 'unsupported' && g.onward === 'unsupported'
  )
  for (const [name, pkg] of [
    ['direct NGO', directPkg],
    ['forwarded grant', forwardedPkg],
  ]) {
    await test(name, 'unsupported', () =>
      verify(pkg, log, vkeys, { ...request, claim: pkg.body.claim })
    )
  }
  const swapped = structuredClone(directPkg)
  const target = swapped.body.steps[0]
  const a = sibling.opening.publicSignals,
    b = target.opening.publicSignals
  const outputs = log.find((e) => e.kind === 'v2_1x5').outputs
  check(
    a[6] === b[6] &&
      a[4] === b[4] &&
      a[1] !== b[1] &&
      outputs[0].cm === BigInt(a[1]) &&
      outputs[1].cm === BigInt(b[1]),
    'sibling setup'
  )
  target.opening = sibling.opening
  await test('same-label sibling substitution', 'reject nullifier', () =>
    verify(swapped, log, vkeys, request)
  )
}
function target(log, index) {
  const e = spends(log)[index],
    receipt = log.find((x) => x.kind === 'receipt')
  return {
    withdrawal: row(e),
    source: ref(receipt),
    sender: receipt.from,
    funder: receipt.to,
    token: profile.token,
    recipient: e.paid[0].to,
    gross: e.data.gross,
    net: e.paid[0].amount,
    fee: e.paid[1].amount,
  }
}
async function main() {
  const phrase = generateMnemonic(wordlist)
  const challenge = { audience: 'fixture', challenge: hex(randomBytes(32)), expiry: 1900000000 }
  const before = await device({ phrase, challenge })
  const { log, checkpoint } = before
  inspect(before)
  await test('all canonical Groth16 proofs', undefined, () => verifyLog(log, vkeys))
  const request = { ...challenge, now: 1800001000, claim: target(log, 1) }
  for (const phase of ['before', 'after']) {
    // The old process has exited. No private cache, note list, proof package or summary goes in.
    const prompt =
      phase === 'before' ? challenge : { ...challenge, challenge: hex(randomBytes(32)) }
    const data =
      phase === 'before' ? before : await device({ phrase, log, checkpoint, challenge: prompt })
    for (const name of data.passed) result(phase + ' ' + name, true)
    if (phase === 'after') {
      result(
        'blank restore of notes, balances, nullifiers, change and rotation',
        same(data.state, before.state)
      )
      result(
        'fresh evidence',
        !same(data.second.body.steps[1].opening.proof, before.second.body.steps[1].opening.proof)
      )
    }
    for (const k of ['first', 'second']) {
      const selected = { ...request, ...prompt, claim: target(log, k === 'first' ? 0 : 1) }
      await test(phase + ' ' + k + ' withdrawal', 'verified', () =>
        verify(data[k], log, vkeys, selected)
      )
    }
  }
  await test('retired keystore root', 'verified', () =>
    verify(before.historical, log, vkeys, { ...request, claim: target(log, 0) })
  )
  await grants(before, request)
  await negatives(before, request)
  await logCases(before, request)
}
try {
  await main()
} catch (err) {
  console.error(err.stack)
  failures++
}
console.log(
  passes,
  'passed,',
  failures,
  'failed in',
  ((performance.now() - start) / 1000).toFixed(2),
  's'
)
process.exit(failures ? 1 : 0)

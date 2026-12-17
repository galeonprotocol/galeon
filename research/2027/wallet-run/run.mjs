// SPDX-License-Identifier: GPL-3.0-or-later
// A phone pays into a vault and is lost. A blank phone restores from the phrase and spends.
// Every proof is real and is checked by the generated verifiers on a local chain. The vault's
// own rules are simulated here, because its contract does not exist yet.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import * as core from '../../../packages/wallet-core/dist/index.js'
import { callWords, deploy, withChain } from '../bls12-381/anvil.mjs'
import { config, contextOf } from './shared.mjs'

const usdc = (x) => BigInt(Math.round(x * 1e6))
const id = () => randomBytes(32).toString('hex')
const log = []
const rows = []
const ok = (text) => console.log('PASS ' + text)

function phone() {
  const child = fork(new URL('device.mjs', import.meta.url), [], { serialization: 'advanced' })
  const ask = (action, input = {}) =>
    new Promise((resolve, reject) => {
      const died = () => reject(new Error('the phone process stopped'))
      child.once('exit', died)
      child.once('message', (m) => {
        child.off('exit', died)
        if (m.error) reject(new Error(m.error))
        else resolve(m.result)
      })
      child.send({ action, input })
    })
  const lose = () => new Promise((done) => child.once('exit', done) && child.kill())
  return { ask, lose }
}
function emit(fields) {
  const height = log.length + 1
  const position = { height, time: 1800000000n + BigInt(height), tx: id(), blockHash: id() }
  const { chain, vault, version } = config
  log.push({ ...position, index: 0, final: true, chain, vault, version, ...fields })
}
const outputs = (cm) => {
  const height = log.length + 1
  return [{ cm, time: 1800000000n + BigInt(height), leaf: core.outputLeaves(log).length }]
}

/** Rebuilds what the proof must state from the call alone, then asks the verifier. */
async function verify(verifiers, { circuit, proof }, expected) {
  const signals = proof.publicSignals
  for (const [i, value] of Object.entries(expected)) assert.equal(signals[i], String(value))
  const words = await callWords('groth16', proof.proof, signals)
  assert(await verifiers[circuit].accepts(words), circuit)
  assert(!(await verifiers[circuit].accepts(words.with(-1, words.at(-1) + 1n))), 'altered signal')
  assert(!(await verifiers[circuit].accepts(words.with(1, words[1] ^ 1n))), 'altered proof')
  rows.push({
    proof: circuit,
    'witness and proof ms': proof.ms,
    'verifier gas': await verifiers[circuit].gas(words),
  })
  return signals.map(BigInt)
}
async function deposit(verifiers, asp, op) {
  const { value, token } = op.call
  const context = contextOf(op.call)
  const [cm] = await verify(verifiers, op, { 1: token, 2: value, 3: context })
  const at = { role: 'asp', slot: 0, commitment: cm }
  const opened = await core.open(config, op.call.aspEnvelope, asp, at)
  const { publicSignals } = op.proof
  emit({ kind: 'deposit', ...op.call, context, outputs: outputs(cm), publicSignals })
  emit({ kind: 'admit', leaf: core.H(opened.label) })
}
async function withdraw(verifiers, op) {
  const { amountOut, envelopes } = op.call
  const spent = BigInt(op.proof.publicSignals[0])
  assert(!core.spends(log).some((e) => e.nullifier === spent), 'already spent')
  const context = contextOf(op.call)
  const t = core.Trees.of(log)
  const [state, keystore, approved] = [t.state, t.keystore, t.asp].map(core.rootOf)
  const expected = { 2: state, 3: keystore, 4: approved, 5: amountOut, 6: config.token, 7: context }
  const [nullifier, cm] = await verify(verifiers, op, expected)
  const { publicSignals } = op.proof
  const fields = { nullifier, amountOut, context, envelopes, outputs: outputs(cm), publicSignals }
  emit({ kind: 'transact_1x1', ...fields })
}

async function main() {
  const verifiers = {}
  for (const c of ['deposit', 'transact_1x1', 'ragequit'])
    verifiers[c] = await deploy(c + '.groth16')
  const view = await core.viewingKem.generateKeyPair()
  const aspKey = await core.viewingKem.serializePublicKey(view.publicKey)
  const aspPub = Buffer.from(aspKey).toString('hex')

  const first = phone()
  const { phrase, registration } = await first.ask('create')
  emit({ kind: 'key', ...registration })
  for (const [counter, value] of [1, 2].entries()) {
    const input = { value: usdc(value), counter: BigInt(counter), aspPub }
    await deposit(verifiers, { view }, await first.ask('deposit', input))
  }
  await withdraw(
    verifiers,
    await first.ask('withdraw', { log, amount: usdc(0.4), destination: 701n })
  )
  const before = await first.ask('state', { log })
  assert.deepEqual([before.notes, before.unspent, before.balance], [3, 2, usdc(2.6)])
  ok('first phone: two deposits and a partial withdrawal')
  await first.lose()

  const second = phone()
  const restore = { phrase, log, mirror: structuredClone(log), checkpoint: core.snapshot(log) }
  assert.deepEqual(await second.ask('restore', restore), before)
  ok('blank phone: same notes and balance, from the phrase alone')

  const pay = { log, amount: usdc(1.5), destination: 702n }
  const op = await second.ask('withdraw', pay)
  await withdraw(verifiers, op)
  await assert.rejects(withdraw(verifiers, op), /already spent/)
  const moved = { ...op, call: { ...op.call, destination: 703n } }
  await assert.rejects(verify(verifiers, moved, { 7: contextOf(moved.call) }))
  assert.equal((await second.ask('state', { log })).balance, usdc(1.1))
  ok('blank phone: spent a restored note. Reusing the proof or changing who is paid is refused')

  const exit = await second.ask('exit', { log })
  const keystore = core.rootOf(core.Trees.of(log).keystore)
  const expected = { 2: keystore, 3: registration.owner, 4: usdc(0.6), 5: config.token }
  const [, cm] = await verify(verifiers, exit, expected)
  assert(core.outputLeaves(log).some((o) => o.cm === cm))
  ok('blank phone: public exit of the other note')
  await second.lose()
  console.table(rows)
}
const start = performance.now()
await withChain(main)
console.log(`done in ${((performance.now() - start) / 1000).toFixed(1)} s`)
process.exit(0)

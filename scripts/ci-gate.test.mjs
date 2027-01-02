import assert from 'node:assert/strict'
import test from 'node:test'
import { checkGate } from './ci-gate.mjs'

const jobs = [
  'lint',
  'typecheck',
  'test-stealth',
  'test-wallet-core',
  'test-prover',
  'test-app',
  'test-circuits',
  'test-contracts',
  'test-relay',
  'test-history',
  'test-site',
  'proofs',
]
const green = Object.fromEntries(jobs.map((job) => [job, { result: 'success' }]))

test('require successful checks, including new jobs, and reject missing checks', () => {
  checkGate(green)
  for (const result of ['failure', 'cancelled', 'skipped']) {
    assert.throws(() => checkGate({ ...green, proofs: { result } }), /proofs/)
  }
  assert.throws(() => checkGate({ ...green, lint: undefined }), /lint/)
  for (const contracts of [undefined, { result: 'skipped' }]) {
    assert.throws(() => checkGate({ ...green, 'test-contracts': contracts }), /test-contracts/)
  }
  assert.throws(() => checkGate({ ...green, future: { result: 'failure' } }), /future/)
})

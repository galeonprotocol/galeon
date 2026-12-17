import assert from 'node:assert/strict'
import test from 'node:test'
import { checkGate } from './ci-gate.mjs'

const jobs = [
  'lint',
  'typecheck',
  'test-stealth',
  'test-wallet-core',
  'proofs',
  'legacy-build',
  'legacy-api',
  'legacy-indexer',
  'legacy-contracts',
]
const green = Object.fromEntries(jobs.map((job) => [job, { result: 'success' }]))
const independent = ['packages/new-work/src/test.ts']

test('require successful checks, including new jobs, and reject missing checks', () => {
  checkGate(green, [])
  for (const result of ['failure', 'cancelled', 'skipped']) {
    assert.throws(() => checkGate({ ...green, proofs: { result } }, independent), /proofs/)
  }
  assert.throws(() => checkGate({ ...green, lint: undefined }, independent), /lint/)
  assert.throws(() => checkGate({ ...green, future: { result: 'failure' } }, independent), /future/)
})

test('legacy failures block shared and legacy changes, plus unknown scope', () => {
  const failed = { ...green, 'legacy-api': { result: 'failure' } }
  checkGate(failed, independent)
  for (const paths of [
    [],
    ['apps/api/a.ts'],
    ['packages/stealth/a.ts'],
    ['pnpm-lock.yaml'],
    ['scripts/coverage.mjs'],
    ['.github/workflows/ci.yml'],
  ]) {
    assert.throws(() => checkGate(failed, paths), /legacy-api/)
  }
  assert.throws(
    () => checkGate({ ...green, 'legacy-api': { result: 'skipped' } }, independent),
    /legacy-api/
  )
})

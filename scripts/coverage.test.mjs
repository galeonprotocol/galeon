import assert from 'node:assert/strict'
import test from 'node:test'
import { coverageLine } from './coverage.mjs'

test('report zero percent but reject an empty report', () => {
  const lines = { total: 1, covered: 0, pct: 0 }
  const run = () => coverageLine('example', { total: { lines } })
  assert.match(run(), /0\/1/)
  lines.total = 0
  assert.throws(run, /invalid coverage/)
})

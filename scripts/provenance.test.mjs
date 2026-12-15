import assert from 'node:assert/strict'
import test from 'node:test'
import { checkProvenance } from './check-provenance.mjs'

test('a tracked source needs both a header and its own record', () => {
  const files = {
    'packages/example/package.json': '{"galeonCleanRoom": true}',
    'packages/example/PROVENANCE.md':
      '| P-001 | test/sample.sol | contributor | 2026-01-01 | fixture@1 |',
    'packages/example/test/sample.sol': '',
  }
  const run = () => checkProvenance(Object.keys(files), (path) => files[path])
  assert.throws(run, /invalid provenance/)
  files['packages/example/test/sample.sol'] = '// Provenance: P-001'
  assert.equal(run(), 1)
  files['packages/example/PROVENANCE.md'] = ''
  assert.throws(run, /invalid provenance/)
  delete files['packages/example/package.json']
  assert.throws(run, /one clean-room workspace/)
})

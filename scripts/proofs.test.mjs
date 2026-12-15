import assert from 'node:assert/strict'
import test from 'node:test'
import { checkArtifacts, checkVerifiers } from './check-proofs.mjs'

test('reject test doubles in value paths, loaders and contract workspaces', () => {
  const files = ['apps/example/pay.ts', 'packages/example/test/check.ts', 'scripts/deploy.mjs']
  for (const file of files) {
    for (const ref of ['MockVerifier', 'FakeProofVerifier', 'mocks/Verifier', 'verifier.fake']) {
      assert.throws(() => checkVerifiers([file], () => "import './" + ref + "'"), /Disallowed/)
    }
  }
  assert.throws(
    () => checkVerifiers(files, () => "getContractFactory('MockVerifier')"),
    /Disallowed/
  )
  assert.throws(
    () => checkVerifiers(files, () => "import { Verifier } from './mocks'"),
    /Disallowed/
  )
  assert.throws(() => checkVerifiers(files, () => "vi.mock('./Verifier')"), /Disallowed/)
  assert.throws(
    () => checkVerifiers(files, () => "const { Verifier } = require('./mocks')"),
    /Disallowed/
  )
  checkVerifiers(files, () => "import './Verifier'")
})

test('empty manifest rejects unexpected files, including opaque names in served directories', () => {
  checkArtifacts(['apps/site/public/icon.svg'], {}, () => '')
  for (const file of [
    'apps/site/public/circuits/extra.bin',
    'static/proofs/key',
    'a.zkey',
    'b.wasm',
  ]) {
    assert.throws(() => checkArtifacts([file], {}, () => ''), /Unexpected/)
  }
})

test('require an exact path and SHA-256 match', () => {
  const file = 'public/artifacts/key.json'
  const digest = () => 'a'.repeat(64)
  const manifest = { [file]: digest() }
  checkArtifacts([file], manifest, digest)
  assert.throws(() => checkArtifacts([], manifest, digest), /Missing/)
  assert.throws(() => checkArtifacts([file], manifest, () => 'b'.repeat(64)), /mismatch/)
  assert.throws(() => checkArtifacts([file, file], manifest, digest), /Unexpected/)
  assert.throws(() => checkArtifacts([], [], digest), /map/)
})

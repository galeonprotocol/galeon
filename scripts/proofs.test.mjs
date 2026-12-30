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

test('reject Foundry calls that fake an answer or replace a verifier', () => {
  const contract = 'packages/example/test/Vault.t.sol'
  for (const code of [
    'vm.mockCall(address(verifier), abi.encode(true));',
    'vm.mockCall(\n  target,\n  abi.encode(true)\n);',
    'vm.mockCall(address(0x0f), data, abi.encode(1));',
    'vm.mockCalls(target, data, answers);',
    'vm.mockCallRevert(target, data, reason);',
    'vm.mockFunction(target, other, data);',
    'vm.etch(address(depositVerifier), code);',
    'vm.etch(target, code);',
    'vm.cloneAccount(source, target);',
    "vm.loadAllocs('state.json');",
    'deployCodeTo("AlwaysTrue.sol", target);',
    'vm.store(address(vault), slot, bytes32(uint256(uint160(address(verifier)))));',
    'vm.store(address(vault), VERIFIER_SLOT, value);',
    'vm.copyStorage(source, address(vault));',
    'vm.rpc("anvil_setCode", params);',
    'vm.rpc("anvil_setStorageAt", params);',
    'address(vm).call(abi.encodeWithSignature("mockCall(address,bytes,bytes)", a, b, c));',
    'address(vm).call(abi.encodeWithSignature("etch(address,bytes)", a, b));',
  ]) {
    assert.throws(() => checkVerifiers([contract], () => code), /Disallowed/, code)
  }
  for (const code of [
    "rpc('anvil_setCode', [verifier.address, code])",
    "rpc('hardhat_setCode', [verifier, code])",
    'await client.setCode({ address: verifier, bytecode })',
  ]) {
    assert.throws(() => checkVerifiers(['scripts/run.mjs'], () => code), /Disallowed/, code)
  }
  checkVerifiers([contract], () => 'store(leaf);\nverifier.verifyProof(proof);')
  checkVerifiers([contract], () => 'vm.prank(owner);\nassertTrue(verifier.verifyProof(proof));')
  checkVerifiers(['apps/example/setup.ts'], () => 'setCode(next)\nshow(verifierName)')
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

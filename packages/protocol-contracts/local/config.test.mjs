// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-048
//
// The configuration file against the local settings, the verification keys and the generated verifiers.
// `test/ConfigFile.t.sol` compares the rest with the contracts. Run it with `pnpm local:test`.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { keccak } from './chain.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url))
const readJson = (path) => JSON.parse(read(path).toString('utf8'))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const bytes = read('../test/vectors/config.json')
const config = JSON.parse(bytes.toString('utf8'))
const { verifiers } = readJson('../generated/verifiers.json')
const manifest = readJson('../../circuits/keys/manifest.json')

// The name of each shape in the configuration, and of its verifier here.
const SHAPES = { deposit: 'deposit', transact_1x1: 'withdrawal', publicReturn: 'publicReturn' }

test('configId in the local settings is the Keccak-256 of the exact bytes', () => {
  const { configId } = readJson('settings.plain.json')
  assert.equal(keccak('0x' + bytes.toString('hex')), configId)
})

test('the verifiers are made from the keys and signals in the configuration', () => {
  assert.deepEqual(Object.keys(config.shapes), Object.keys(SHAPES))
  assert.deepEqual(Object.keys(verifiers).sort(), Object.values(SHAPES).sort())
  for (const [shape, name] of Object.entries(SHAPES)) {
    const expected = config.shapes[shape]
    const { key, signals, creationCode } = verifiers[name]
    assert.deepEqual(signals, expected.signals, name)
    const keyBytes = read('../../circuits/keys/' + key)
    assert.equal(sha256(keyBytes), expected.verificationKeySha256, name)
    const circuit = key.replace('.vk.json', '')
    for (const [type, field] of [
      ['r1cs', 'r1csSha256'],
      ['wasm', 'wasmSha256'],
      ['zkey', 'zkeySha256'],
    ]) {
      assert.equal(manifest.files[`${circuit}.${type}`].sha256, expected[field], `${name} ${type}`)
    }

    // Each signal has its own point in the key. The code of the verifier has them all.
    const { IC } = JSON.parse(keyBytes.toString('utf8'))
    assert.equal(IC.length, signals.length + 1)
    for (const coordinate of IC.flatMap(([x, y]) => [x, y])) {
      const digits = BigInt(coordinate).toString(16).padStart(128, '0')
      for (const half of [digits.slice(0, 64), digits.slice(64)]) {
        assert.ok(creationCode.includes(half.replace(/^(00)+/, '')), name + ' key point')
      }
    }
  }
})

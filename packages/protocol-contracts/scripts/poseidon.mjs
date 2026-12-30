// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-005
//
// Generates the two Poseidon contracts with circomlibjs 0.1.7 and the BLS12-381 constants, and writes
// generated/poseidon.json. With --check, only compares. For test assets: the code has no review.
//
// It downloads the npm package into the ignored cache folder and refuses it unless its SHA-256 and the
// one of the generator file match. Both results have a pinned SHA-256 too. It needs Foundry for Keccak.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const PACKAGE = 'https://registry.npmjs.org/circomlibjs/-/circomlibjs-0.1.7.tgz'
const PACKAGE_SHA256 = '03f712632a6fd7fb5b2a8a8421f1ed7ee5ea7b4a18834460652a2c0ef4012893'
const GENERATOR_SHA256 = '6b94409b7e6650355b1561aa4bcbfbee84a6434cd690103d5a80f96e207e5c84'
const RESULTS = {
  2: { bytes: 9616, sha256: 'd4ad47da638cbe29a9ae43f670eb6d50ea4df96254cb40540f89a7b1686682f4' },
  3: { bytes: 12475, sha256: '61f1b689776f95a1dfb3042bd228f53b5a6ae3941b5e87535379d49717669f72' },
}

const file = (path) => fileURLToPath(new URL('../' + path, import.meta.url))
const output = file('generated/poseidon.json')

function same(name, found, expected) {
  if (found !== expected) throw new Error(`${name}: expected ${expected}, found ${found}`)
}
const sha256 = (data) => createHash('sha256').update(data).digest('hex')

// The generator written for BN254, with its partial rounds and its field order replaced by those of
// BLS12-381. The third and last change is the constants file, which `generate` writes.
function change(source) {
  const swap = (text, from, to) => {
    same('Places to change', text.split(from).length - 1, 1)
    return text.replace(from, to)
  }
  let text = swap(source, '[56, 57, 56, 60, 60, 63, 64, 63]', '[56, 56, 56]')
  text = swap(
    text,
    '0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001',
    '0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001'
  )
  return text
}

// Stand-ins for the few helpers it takes from ethers 5 and ffjavascript, so nothing else is installed.
const ETHERS = `
import { execFileSync } from 'node:child_process'
const hexlify = (bytes) => '0x' + Buffer.from(bytes).toString('hex')
const arrayify = (hex) => [...Buffer.from(hex.slice(2), 'hex')]
const toUtf8Bytes = (text) => Buffer.from(text, 'utf8')
const keccak256 = (bytes) =>
  execFileSync('cast', ['keccak', hexlify(bytes)], { encoding: 'utf8' }).trim()
export const ethers = { utils: { hexlify, arrayify, toUtf8Bytes, keccak256 } }
`
const FFJAVASCRIPT = `
const unstringifyBigInts = (value) =>
  typeof value === 'string'
    ? BigInt(value)
    : Array.isArray(value)
      ? value.map(unstringifyBigInts)
      : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unstringifyBigInts(v)]))
export const utils = { unstringifyBigInts }
export const Scalar = {
  e: BigInt,
  isNegative: (a) => a < 0n,
  add: (a, b) => a + b,
  shl: (a, bits) => a << BigInt(bits),
  toString: (a, radix) => a.toString(radix),
}
`

async function generate(work) {
  const response = await fetch(PACKAGE)
  if (!response.ok) throw new Error('Download failed: ' + response.status)
  const archive = Buffer.from(await response.arrayBuffer())
  same('Package SHA-256', sha256(archive), PACKAGE_SHA256)
  writeFileSync(join(work, 'package.tgz'), archive)
  const wanted = ['poseidon_gencontract.js', 'evmasm.js'].map((name) => 'package/src/' + name)
  execFileSync('tar', ['-xzf', join(work, 'package.tgz'), '-C', work, ...wanted])

  const source = join(work, wanted[0])
  const original = readFileSync(source)
  same('Generator SHA-256', sha256(original), GENERATOR_SHA256)
  writeFileSync(source, change(original.toString('utf8')))

  const constants = JSON.parse(readFileSync(file('scripts/poseidon-constants.json'), 'utf8'))
  const sizes = ['1', '2', '3'].map((inputs) => constants[inputs])
  const tables = { C: sizes.map((s) => s.roundConstants), M: sizes.map((s) => s.matrix) }
  writeFileSync(
    join(work, 'package/src/poseidon_constants.js'),
    'export default ' + JSON.stringify(tables)
  )
  writeFileSync(join(work, 'package/package.json'), '{"type":"module"}')
  for (const [name, code] of Object.entries({ ethers: ETHERS, ffjavascript: FFJAVASCRIPT })) {
    const folder = join(work, 'package/node_modules', name)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'package.json'), '{"type":"module","main":"index.js"}')
    writeFileSync(join(folder, 'index.js'), code)
  }

  const { createCode } = await import(pathToFileURL(source).href)
  const result = {
    about: 'Creation code made by scripts/poseidon.mjs. Test assets only. Never edit it by hand.',
    generator: 'circomlibjs 0.1.7, src/poseidon_gencontract.js',
    generatorSha256: GENERATOR_SHA256,
  }
  for (const [inputs, expected] of Object.entries(RESULTS)) {
    const creationCode = createCode(Number(inputs))
    const bytes = Buffer.from(creationCode.slice(2), 'hex')
    same(`Poseidon ${inputs} length`, bytes.length, expected.bytes)
    same(`Poseidon ${inputs} SHA-256`, sha256(bytes), expected.sha256)
    result['poseidon' + inputs] = { sha256: expected.sha256, creationCode }
  }
  return result
}

mkdirSync(file('cache'), { recursive: true })
const work = mkdtempSync(file('cache/poseidon-'))
let result
try {
  result = await generate(work)
} finally {
  rmSync(work, { recursive: true, force: true })
}

if (process.argv[2] === '--check') {
  if (!isDeepStrictEqual(JSON.parse(readFileSync(output, 'utf8')), result)) {
    throw new Error('generated/poseidon.json is out of date. Run pnpm poseidon:generate')
  }
  console.log('Poseidon contracts checked')
} else {
  mkdirSync(file('generated'), { recursive: true })
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n')
  console.log('Poseidon contracts written')
}

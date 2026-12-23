// SPDX-License-Identifier: GPL-3.0-or-later
// Compiles the Privacy Pools v2 circuits for BLS12-381 and makes throwaway keys.
//   node build.mjs                         every circuit, with Groth16 and PLONK keys
//   node build.mjs deposit transact_1x1    only these, with Groth16 keys
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { download, here, noteShapes, noteTag, once, run, sha256, shapes, work } from './common.mjs'
import { convert } from './setup.mjs'

const release = 'https://github.com/0xbow-io/privacy-pools-v2-monorepo/releases/download/v1.0.0/'
// Proposed upstream in https://github.com/iden3/circomlib/pull/176. Open and not reviewed.
const poseidon =
  'https://raw.githubusercontent.com/IceColdCasino/circomlib/4fef2e31ec6dddef000c05f5783b3ccc53128090/circuits/'
const bn254Tag = '3791694183000795315792098099581407680958131641292811872617553086713867485913'
// A different compiler or source gives different circuits, so the results would not compare.
const expected = {
  deposit: '7a713e453900fc34e1de8ee8e4c5dd63469825d49a887724efb5e1d97763056f',
  transact_1x1: 'f3a5fdd79453d46bb15301d01a2180f23870b99886d1197068893d25abc385d1',
  transact_1x5: '67cf0ac075f5ded7e86040f49813e787d38534d7c4db7f17d26665aff301a10b',
  ragequit: '33a612b1bdd0af8079fce2adf753304eeace509d5c1604c66edea7b80de6cb72',
}
const snark = here + 'node_modules/.bin/snarkjs'
const all = [...shapes, ...noteShapes]
const only = process.argv.slice(2)
const unknown = only.filter((shape) => !all.includes(shape))
if (unknown.length) throw new Error('no circuit called ' + unknown.join(', '))
const wanted = only.length ? only : all
const step = (text) => console.log('>', text)
const quiet = (file, args) => run(file, args, { stdio: ['ignore', 'pipe', 'inherit'] })

function sources() {
  const archive = download(
    'circuits.tgz',
    release + 'circuits-source-v1.0.0.tar.gz',
    'bae57c1a4d58a18f423d2b16bfe1989364e3a9da980e9bd429b2fb2a00746290'
  )
  rmSync(work + 'lib', { recursive: true, force: true })
  rmSync(work + 'circuits-source', { recursive: true, force: true })
  mkdirSync(work + 'lib')
  run('tar', ['-xzf', archive, '-C', work])
  cpSync(here + 'node_modules/circomlib', work + 'lib/circomlib', { recursive: true })
  cpSync(here + 'node_modules/@zk-kit', work + 'lib/@zk-kit', { recursive: true })
  // Compiling with `-p bls12381` alone keeps the BN254 hash constants. Replace them all.
  const files = {
    'poseidon_bls12_381.circom': [
      'poseidon.circom',
      '83e040fa32262571e36362ae08a9c5c4cd65686b44b5303fef800305ee3b0b89',
    ],
    'poseidon_constants_bls12_381.circom': [
      'poseidon_constants_bls12_381.circom',
      '449a314fcdb15a30e9947ea25dcb2634ff4b404ed06a83775e16a6ee820a56d4',
    ],
  }
  for (const [name, [target, pin]] of Object.entries(files)) {
    cpSync(download(name, poseidon + name, pin), work + 'lib/circomlib/circuits/' + target)
  }
  const transact = work + 'circuits-source/circuits/templates/Transact.circom'
  const text = readFileSync(transact, 'utf8')
  if (text.split(bn254Tag).length !== 2) throw new Error('note tag not found once')
  writeFileSync(transact, text.replace(bn254Tag, String(noteTag)))
}
function compile(shape) {
  const main = work + 'circuits-source/circuits/main/'
  const file = main + (shape.startsWith('transact') ? 'transact/' : '') + shape + '.circom'
  const libs = ['-l', work + 'lib', '-l', work + 'lib/circomlib/circuits']
  quiet('circom', [file, '-p', 'bls12381', '--O1', '--r1cs', '--wasm', ...libs, '-o', work])
  const found = sha256(readFileSync(work + shape + '.r1cs'))
  if (found !== expected[shape]) throw new Error(`${shape}: unexpected circuit ${found}`)
}
function localPowers(target) {
  const entropy = '-e=' + randomBytes(32).toString('hex')
  quiet(snark, ['powersoftau', 'new', 'bls12-381', '16', work + 'a.ptau'])
  quiet(snark, ['powersoftau', 'contribute', work + 'a.ptau', work + 'b.ptau', '--name=x', entropy])
  quiet(snark, ['powersoftau', 'prepare', 'phase2', work + 'b.ptau', target])
}
function keys(shape) {
  const base = work + shape
  const entropy = '-e=' + randomBytes(32).toString('hex')
  const file = (name) => `${base}.${name}.zkey`
  quiet(snark, ['groth16', 'setup', base + '.r1cs', work + 'groth16.ptau', file('zero')])
  quiet(snark, ['zkey', 'contribute', file('zero'), file('groth16'), '--name=x', entropy])
  const systems = shapes.includes(shape) && !only.length ? ['groth16', 'plonk'] : ['groth16']
  if (systems.includes('plonk')) {
    quiet(snark, ['plonk', 'setup', base + '.r1cs', work + 'plonk.ptau', file('plonk')])
  }
  for (const system of systems) {
    const stem = `${base}.${system}`
    quiet(snark, ['zkey', 'export', 'verificationkey', stem + '.zkey', stem + '.vkey.json'])
  }
}

const version = String(run('circom', ['--version'])).trim()
if (version !== 'circom compiler 2.2.3') throw new Error('needs circom 2.2.3, found ' + version)
mkdirSync(work, { recursive: true })
step('circuit sources and BLS12-381 hash constants')
sources()
for (const shape of wanted) {
  step('compile ' + shape)
  compile(shape)
}
step('throwaway powers of tau for Groth16 (slow)')
await once('groth16.ptau', localPowers)
if (!only.length) {
  step("Midnight's public setup for PLONK")
  await once('plonk.ptau', convert)
}
for (const shape of wanted) {
  step('keys for ' + shape)
  keys(shape)
}
console.log('built')
process.exit(0)

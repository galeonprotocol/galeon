// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the Privacy Pools v2 circuits for BLS12-381 from pinned sources.
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { r1cs } from 'snarkjs'
import { circom } from './circom.mjs'
import { download, sha256, work } from './files.mjs'

// A different compiler or source gives a different circuit, so each r1cs file is pinned.
export const R1CS = {
  deposit: '7a713e453900fc34e1de8ee8e4c5dd63469825d49a887724efb5e1d97763056f',
  transact_1x1: 'f3a5fdd79453d46bb15301d01a2180f23870b99886d1197068893d25abc385d1',
  ragequit: '33a612b1bdd0af8079fce2adf753304eeace509d5c1604c66edea7b80de6cb72',
}
export const CIRCUITS = Object.keys(R1CS)

const SOURCE = [
  'circuits-source-v1.0.0.tar.gz',
  'https://github.com/0xbow-io/privacy-pools-v2-monorepo/releases/download/v1.0.0/circuits-source-v1.0.0.tar.gz',
  'bae57c1a4d58a18f423d2b16bfe1989364e3a9da980e9bd429b2fb2a00746290',
]
// Proposed upstream in https://github.com/iden3/circomlib/pull/176. Open and not reviewed.
const POSEIDON =
  'https://raw.githubusercontent.com/IceColdCasino/circomlib/4fef2e31ec6dddef000c05f5783b3ccc53128090/circuits/'
const CONSTANTS = [
  [
    'poseidon_bls12_381.circom',
    'poseidon.circom',
    '83e040fa32262571e36362ae08a9c5c4cd65686b44b5303fef800305ee3b0b89',
  ],
  [
    'poseidon_constants_bls12_381.circom',
    'poseidon_constants_bls12_381.circom',
    '449a314fcdb15a30e9947ea25dcb2634ff4b404ed06a83775e16a6ee820a56d4',
  ],
]
// Poseidon of the text "privacy_pools_note" over each field. The source holds the BN254 value.
const BN254_NOTE_TAG =
  '3791694183000795315792098099581407680958131641292811872617553086713867485913'
export const NOTE_TAG =
  '19400509802338060149895130573397111920411781817193903632279402873440380504273'

const packageDir = (name) => dirname(createRequire(import.meta.url).resolve(`${name}/package.json`))

/** Compiling with `-p bls12381` alone keeps the BN254 hash constants, so this replaces them. */
function prepareSources(folder) {
  const lib = join(folder, 'lib')
  const source = join(folder, 'circuits-source')
  mkdirSync(lib)
  execFileSync('tar', ['-xzf', download(...SOURCE), '-C', folder])
  for (const name of ['circomlib', '@zk-kit/binary-merkle-root.circom']) {
    cpSync(packageDir(name), join(lib, name), { recursive: true, dereference: true })
  }
  for (const [name, target, pin] of CONSTANTS) {
    cpSync(download(name, POSEIDON + name, pin), join(lib, 'circomlib/circuits', target))
  }
  const transact = join(source, 'circuits/templates/Transact.circom')
  const parts = readFileSync(transact, 'utf8').split(BN254_NOTE_TAG)
  if (parts.length !== 2) throw new Error('expected the BN254 note tag once in Transact.circom')
  writeFileSync(transact, parts.join(NOTE_TAG))
  return { lib, source }
}

/** Reads the names of the public signals, in proof order, from circom's symbol file. */
function publicSignals(path, count) {
  const names = Array(count)
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const [, index, , name] = line.split(',')
    // Only the circuit's own signals: "main.value", not "main.child.value".
    const own = /^main\.([^.]+)$/.exec(name)
    if (own && index >= 1 && index <= count) names[index - 1] = own[1]
  }
  if (names.includes(undefined)) throw new Error(`${path}: public signal without a name`)
  return names
}

async function compile({ lib, source }, name, target) {
  const folder = name.startsWith('transact') ? 'transact' : '.'
  const file = join(source, 'circuits/main', folder, name + '.circom')
  const libs = ['-l', lib, '-l', join(lib, 'circomlib/circuits')]
  circom([file, '-p', 'bls12381', '--O1', '--r1cs', '--wasm', '--sym', ...libs, '-o', target])
  const base = join(target, name)
  const found = sha256(base + '.r1cs')
  if (found !== R1CS[name]) throw new Error(`${name}: unexpected circuit ${found}`)
  renameSync(join(target, name + '_js', name + '.wasm'), base + '.wasm')
  const { nConstraints, nPubInputs, nOutputs } = await r1cs.info(base + '.r1cs')
  const signals = publicSignals(base + '.sym', nPubInputs + nOutputs)
  rmSync(join(target, name + '_js'), { recursive: true })
  rmSync(base + '.sym')
  return { constraints: nConstraints, signals }
}

/**
 * Writes `<name>.r1cs` and `<name>.wasm` for each circuit to `target`, and returns the number
 * of constraints and the public signals of each. Stops if a circuit isn't the pinned one.
 */
export async function buildCircuits(target, names = CIRCUITS) {
  mkdirSync(work, { recursive: true })
  mkdirSync(target, { recursive: true })
  const temporary = mkdtempSync(join(work, 'build-'))
  try {
    const sources = prepareSources(temporary)
    const built = {}
    for (const name of names) built[name] = await compile(sources, name, target)
    return built
  } finally {
    rmSync(temporary, { recursive: true })
  }
}

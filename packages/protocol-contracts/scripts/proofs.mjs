// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-015
//
// Writes the real proofs of the circuits package as call data in test/vectors/proofs.json. With
// --check, only compares. snarkjs 0.8.0 encodes them: A, B and C in 512 bytes, then the signals. Each
// source file has its SHA-256 here.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const PROOFS = {
  deposit: ['deposit.json', '2776e3775ae4cf72ff6af09758a4aec9ba4b92148f8ed2a64ad3c8ff111e3784'],
  withdrawal: [
    'transact_1x1.json',
    '23d4a202368c30815157a937a0ce5b696474f80a891fce2d52799bc734cc0842',
  ],
  publicReturn: [
    'ragequit.json',
    'cf5f30d74f241316dcd58270594cc6794d6b618940d9efe48ec2e61715ee60e5',
  ],
}

const file = (path) => fileURLToPath(new URL('../' + path, import.meta.url))
const output = file('test/vectors/proofs.json')
const { groth16 } = createRequire(file('../circuits/package.json'))('snarkjs')

const result = {}
for (const [name, [source, sha256]] of Object.entries(PROOFS)) {
  const bytes = readFileSync(file('../circuits/test/proofs/' + source))
  const found = createHash('sha256').update(bytes).digest('hex')
  if (found !== sha256) throw new Error(`${source}: expected ${sha256}, found ${found}`)
  const { proof, publicSignals } = JSON.parse(bytes)
  const callData = await groth16.exportSolidityCallData(proof, publicSignals)
  const words = callData.match(/0x[0-9a-f]{64}/g)
  if (words.length !== 16 + publicSignals.length) throw new Error('Wrong length: ' + source)
  const proofWords = words.slice(0, 16).map((word) => word.slice(2))
  result[name] = { proof: '0x' + proofWords.join(''), signals: publicSignals }
}

if (process.argv[2] === '--check') {
  if (!isDeepStrictEqual(JSON.parse(readFileSync(output, 'utf8')), result)) {
    throw new Error('test/vectors/proofs.json is out of date. Run node scripts/proofs.mjs')
  }
  console.log('Proof vectors checked:', Object.keys(result).length)
} else {
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n')
  console.log('Proof vectors written:', Object.keys(result).length)
}
// snarkjs keeps worker threads open.
process.exit(0)

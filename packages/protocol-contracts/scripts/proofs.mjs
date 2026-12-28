// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-015
//
// Writes real proofs as call data for the tests. With --check, only compares. snarkjs 0.8.0 encodes
// them: A, B and C in 512 bytes, then the signals. Each source file has its SHA-256
// here.
//
//   node scripts/proofs.mjs [--check]            test/vectors/proofs.json, from the circuits package
//   node scripts/proofs.mjs [--check] <folder>   also test/vectors/vault-proofs.json, from that folder
//
// The second file has the proofs made for the setting in test/VaultBase.sol, with everything in them
// that a test needs. Without <folder>, only the first file is written or compared.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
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

// Registrations and the approvals update have no proof, only the values that the wallet chose.
const VAULT = {
  R1: ['R1.json', '0238574efb5862f7bf4b4cc794342debb089af6d1e36b9f088bc37bb1619a865'],
  R2: ['R2.json', 'fb6f9f668a4d629b0d7564042283ba2272390659e3e68abeb67a5075966304a1'],
  D1: ['D1.json', 'f4ca98cc4a56c8561f17a738943034d8483928f529fadf3f2a3b66e79acb6608'],
  D2: ['D2.json', '45547d5ca559e6d56d7de465fe567bb982c422da3e53c3182bd0550de7460644'],
  AP1: ['AP1.json', '681705fe0f6294022731b5f57ebdfc2d4d998ee72aab52101451b9525261c2fd'],
  W1: ['W1.json', 'a4ff1af00dceee9216179ef6653d6c8e6157f18d2eade4ba590339576d68eef8'],
  W2: ['W2.json', 'e9d02374f432aa33af842e0ca6f296c93279aa7c7533c3529c5a14a5e1d8a59b'],
  W3: ['W3.json', '98b2b55ad6c115fa2125ac8c515f9f24affbaa3491b452930880fcdf3651480f'],
  D3: ['D3.json', 'dce1e455f1356f9117c3d2cb770318b8f9769170c6b8e6cfc1b1046861b958c2'],
  P1: ['P1.json', '5bf8e0b0079796df07885cb0f528ccb5e484a2113c9b2df179f4afa0ddd62e8c'],
  P2: ['P2.json', '79a738dcb3a48cc9f10a80385c63ff30c1eb1a8afc641d2e9f028680d7c45a07'],
  W4: ['W4.json', '268843bf297a85a219682f95c97e623a54b03815108f1fd6df03e39a098e6b1e'],
  W5: ['W5.json', '288f1d898c8e0bff867eb632051b60a3bd483e527c2aa0f52c9f220dbe5307dd'],
  P3: ['P3.json', 'bcdbfee78b24784257a44eface9c2fe1b842cba033b0f787bc36f7b081847e79'],
  D4: ['D4.json', '7c701b124b71595a8e3f1221fab57db7f6a9560b66c0743141130a43d9ff9d5b'],
}

const file = (path) => fileURLToPath(new URL('../' + path, import.meta.url))
const { groth16 } = createRequire(file('../circuits/package.json'))('snarkjs')

async function encode(folder, [source, sha256]) {
  const bytes = readFileSync(join(folder, source))
  const found = createHash('sha256').update(bytes).digest('hex')
  if (found !== sha256) throw new Error(`${source}: expected ${sha256}, found ${found}`)
  const { proof, publicSignals, chosen } = JSON.parse(bytes)
  if (!proof) {
    // No proof depends on an owner's viewing key, so the tests use their own.
    delete chosen.viewingKey
    return chosen
  }
  const callData = await groth16.exportSolidityCallData(proof, publicSignals)
  const words = callData.match(/0x[0-9a-f]{64}/g)
  if (words.length !== 16 + publicSignals.length) throw new Error('Wrong length: ' + source)
  const proofWords = words.slice(0, 16).map((word) => word.slice(2))
  return { proof: '0x' + proofWords.join(''), signals: publicSignals }
}

async function run(name, folder, sources, check) {
  const output = file('test/vectors/' + name)
  const result = {}
  for (const [id, source] of Object.entries(sources)) result[id] = await encode(folder, source)
  if (!check) writeFileSync(output, JSON.stringify(result, null, 2) + '\n')
  else if (!isDeepStrictEqual(JSON.parse(readFileSync(output, 'utf8')), result)) {
    throw new Error(`test/vectors/${name} is out of date. Run node scripts/proofs.mjs`)
  }
  const count = Object.keys(result).length
  console.log(`${name} ${check ? 'checked' : 'written'}: ${count}`)
}

const args = process.argv.slice(2)
const check = args.includes('--check')
const folder = args.find((arg) => arg !== '--check')
await run('proofs.json', file('../circuits/test/proofs'), PROOFS, check)
if (folder) await run('vault-proofs.json', folder, VAULT, check)
// snarkjs keeps worker threads open.
process.exit(0)

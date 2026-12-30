// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-014
//
// Generates the three Groth16 verifiers from the committed verification keys with the template of
// snarkjs 0.8.0, compiles them and writes generated/verifiers.json. With --check, only compares.
//
// It refuses a key whose SHA-256 or number of signals differs from the key manifest, and a template, a
// source or a creation code whose SHA-256 differs from the ones below. The source has every number of the
// key, so its hash fixes the key too. The sources are exactly what the generator writes, kept as text in
// the JSON file. It needs `pnpm install` and Foundry 1.11.0.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const TEMPLATE_SHA256 = 'e3c2c6cb4013a0a778c3cf1152ae360bb7f9f87ed23a35f9e7f4715adbc9f3ad'
const VERIFIERS = {
  deposit: {
    key: 'deposit.vk.json',
    sourceSha256: '143851f40d7f1c36df7b7d1193b64fe1591dfe0e39ed0d8508ae53af048fb0d7',
    creationCodeSha256: '111a3809dbe6493dd695a687cc6a1eb0a677f0f4f2dce4fb615a644b4b2cc8e6',
  },
  withdrawal: {
    key: 'transact_1x1.vk.json',
    sourceSha256: '9cd1e7f09ae060c2b9f82323125a7e13d22a0e9b26718125dd0b914f34428e83',
    creationCodeSha256: 'ea58d51d5e95b152370d9914060007d3ff434be4595b1d8ef80674ad002a39d7',
  },
  publicReturn: {
    key: 'ragequit.vk.json',
    sourceSha256: 'aacadf28e911c381a3eaca2de0b904c8ab44fcf4b8addd616898b5683eefbefa',
    creationCodeSha256: 'ae24852b89f4abdad868dd0430aa51b68cdc8692ca8324cce9dbf62694dde7b0',
  },
}
// The compiler settings of foundry.toml, without this package's paths, so that the metadata hash in the
// code is the same on every machine.
const FOUNDRY = `[profile.default]
src = "src"
out = "out"
libs = []
auto_detect_remappings = false
solc_version = "0.8.39"
evm_version = "prague"
optimizer = true
optimizer_runs = 200
`

const file = (path) => fileURLToPath(new URL('../' + path, import.meta.url))
const output = file('generated/verifiers.json')
const keys = file('../circuits/keys')

const sha256 = (data) => createHash('sha256').update(data).digest('hex')
function same(name, found, expected) {
  if (found !== expected) throw new Error(`${name}: expected ${expected}, found ${found}`)
}

// snarkjs belongs to the circuits package, and ejs, which fills in the template, to snarkjs.
const fromCircuits = createRequire(file('../circuits/package.json'))
const entry = fromCircuits.resolve('snarkjs')
const folder = join(dirname(entry), '..')
same('snarkjs', JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version, '0.8.0')
const ejs = createRequire(entry)('ejs')
const template = readFileSync(join(folder, 'templates/verifier_groth16_bls12381.sol.ejs'), 'utf8')
same('Template SHA-256', sha256(template), TEMPLATE_SHA256)

const manifest = JSON.parse(readFileSync(join(keys, 'manifest.json'), 'utf8'))

mkdirSync(file('cache'), { recursive: true })
const work = mkdtempSync(file('cache/verifiers-'))
const verifiers = {}
try {
  writeFileSync(join(work, 'foundry.toml'), FOUNDRY)
  mkdirSync(join(work, 'src'))
  for (const [name, { key, sourceSha256 }] of Object.entries(VERIFIERS)) {
    const bytes = readFileSync(join(keys, key))
    same(key + ' SHA-256', sha256(bytes), manifest.files[key].sha256)
    const content = JSON.parse(bytes)
    same(key + ' protocol', `${content.protocol} ${content.curve}`, 'groth16 bls12381')
    const { signals } = manifest.circuits[key.replace('.vk.json', '')]
    same(key + ' signals', content.nPublic, signals.length)
    same(key + ' points', content.IC.length, signals.length + 1)

    const source = ejs.render(template, content)
    same(name + ' source SHA-256', sha256(source), sourceSha256)
    writeFileSync(join(work, `src/${name}.sol`), source)
    verifiers[name] = { key, signals, sourceSha256, source }
  }
  execFileSync('forge', ['build', '--root', work, '--force'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  for (const [name, { creationCodeSha256 }] of Object.entries(VERIFIERS)) {
    const built = readFileSync(join(work, `out/${name}.sol/Groth16Verifier.json`), 'utf8')
    const creationCode = JSON.parse(built).bytecode.object
    const found = sha256(Buffer.from(creationCode.slice(2), 'hex'))
    same(name + ' creation code SHA-256', found, creationCodeSha256)
    Object.assign(verifiers[name], { creationCodeSha256, creationCode })
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}

const result = {
  about:
    'Made by scripts/verifiers.mjs. Throwaway test keys, test assets only. Never edit by hand.',
  generator: 'snarkjs 0.8.0, templates/verifier_groth16_bls12381.sol.ejs',
  templateSha256: TEMPLATE_SHA256,
  compiler: 'Solidity 0.8.39, EVM version prague, optimizer on with 200 runs',
  verifiers,
}
if (process.argv[2] === '--check') {
  if (!isDeepStrictEqual(JSON.parse(readFileSync(output, 'utf8')), result)) {
    throw new Error('generated/verifiers.json is out of date. Run pnpm verifiers:generate')
  }
  console.log('Verifiers checked:', Object.keys(verifiers).length)
} else {
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n')
  console.log('Verifiers written:', Object.keys(verifiers).length)
}

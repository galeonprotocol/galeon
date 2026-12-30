// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-043
//
// Writes everything needed to run the vault on a local chain, or to deploy it to Base Sepolia, into a new
// folder, without contract source:
//
//   node scripts/export-bundle.mjs <new folder> [--usdc <address>] [--build <folder>] [--allow-changes]
//
// It has the ABIs, the creation code of every contract with its hashes and the commit it comes from, the
// configuration file behind configId, one real proof per verifier, and the files of local/. It builds in
// cache/local-chain unless told otherwise, so it doesn't touch the normal out/.
//
// It refuses a working tree with changes. With --allow-changes the bundle names no commit, and only works on
// a local chain.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'

import { keccak, rpc, same } from '../local/chain.mjs'
import { checkSettings, testEncryptionKey } from '../local/settings.mjs'
import { commitOf } from './commit.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const PROXY = 'node_modules/@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol'
const SOURCES = ['src', 'test/TestUsdc.sol', 'local/RehearsalReleases.sol', PROXY]
const COPIED = [
  'README.md',
  'BASE-SEPOLIA.md',
  'chain.mjs',
  'deploy.mjs',
  'known-proofs.mjs',
  'local.mjs',
  'network.mjs',
  'record.mjs',
  'rehearse.mjs',
  'screen.mjs',
  'sepolia.mjs',
  'settings.base-sepolia.json',
  'settings.mjs',
  'signer.mjs',
  'steps.mjs',
  'upgrade.mjs',
]
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))
const sha256 = (hex) =>
  createHash('sha256')
    .update(Buffer.from(hex.slice(2), 'hex'))
    .digest('hex')

/** A variable such as FOUNDRY_OPTIMIZER_RUNS would change the code, and no commit would show it. */
function cleanEnvironment() {
  const kept = Object.entries(process.env).filter(
    ([name]) => name === 'FOUNDRY_OFFLINE' || !/^(FOUNDRY|DAPP)_/.test(name)
  )
  return Object.fromEntries(kept)
}

/** What foundry.toml says, as the compiler writes it into the metadata of each contract. */
const COMPILER = {
  version: '0.8.39',
  evmVersion: 'prague',
  optimizer: { enabled: true, runs: 200 },
  metadata: { bytecodeHash: 'ipfs' },
  libraries: {},
  remappings: ['@openzeppelin/contracts/=node_modules/@openzeppelin/contracts/'],
}

/**
 * A `.env` file, which git ignores, or the settings of Foundry in the home folder can change the code too. So
 * this reads what each contract was compiled with.
 */
function requireCompiler(name, { metadata }) {
  const { compilationTarget: _, ...settings } = metadata.settings
  const found = { version: metadata.compiler.version.split('+')[0], ...settings }
  if (!isDeepStrictEqual(found, COMPILER)) {
    throw new Error(`Refused: ${name} was compiled with other settings: ${JSON.stringify(found)}`)
  }
}

function build(folder) {
  const args = ['--ast', '--out', join(folder, 'out'), '--cache-path', join(folder, 'cache')]
  execFileSync('forge', ['build', ...SOURCES, ...args], {
    cwd: root,
    env: cleanEnvironment(),
    stdio: 'pipe', // an error shows what it caught
  })
  return (file, name = file) => {
    const text = readFileSync(join(folder, `out/${file}.sol/${name}.json`), 'utf8')
    const artifact = JSON.parse(text)
    requireCompiler(name, artifact)
    return artifact
  }
}

/** Every immutable of a source, by the ID that the compiler gave it. */
function immutableNames(node, names = {}) {
  if (node?.nodeType === 'VariableDeclaration' && node.mutability === 'immutable') {
    names[node.id] = node.name
  }
  for (const child of Object.values(node ?? {})) {
    if (child && typeof child === 'object') immutableNames(child, names)
  }
  return names
}

/** Where the deployed code holds each fixed value: name to byte offsets of 32-byte words. */
function immutables(artifact, contract) {
  const names = {}
  for (const source of ['VaultTrees', 'GaleonVault', 'UUPSUpgradeable']) {
    immutableNames(artifact(source).ast, names)
  }
  const places = {}
  for (const [id, list] of Object.entries(contract.deployedBytecode.immutableReferences)) {
    if (!names[id] || list.some(({ length }) => length !== 32)) {
      throw new Error('Unknown immutable: ' + id)
    }
    places[names[id]] = list.map(({ start }) => start)
  }
  return places
}

const freePort = () =>
  new Promise((done, fail) => {
    const server = createServer().once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => done(port))
    })
  })

/** Runs each creation code on an empty local chain, without a transaction, to get the code it leaves. */
async function deployedCodes(creationCodes) {
  const port = await freePort()
  const url = 'http://127.0.0.1:' + port
  const anvil = spawn('anvil', ['--port', String(port), '--hardfork', 'prague'], {
    stdio: 'ignore',
  })
  try {
    for (let i = 0; ; i++) {
      try {
        await rpc(url, 'eth_chainId')
        break
      } catch (error) {
        if (i === 100) throw error
        await new Promise((next) => setTimeout(next, 100))
      }
    }
    const codes = {}
    for (const [name, data] of Object.entries(creationCodes)) {
      codes[name] = await rpc(url, 'eth_call', { data }, 'latest')
    }
    return codes
  } finally {
    anvil.kill()
  }
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    usdc: { type: 'string' },
    build: { type: 'string' },
    'allow-changes': { type: 'boolean', default: false },
  },
})
const [target] = positionals
if (!target) throw new Error('Name a new folder for the bundle')
const commit = commitOf(root, values['allow-changes'])
const settings = {
  ...readJson('local/settings.plain.json'),
  approvalsEncryptionKey: testEncryptionKey(),
}
// Whoever exports takes the address from the public list of its issuer.
const forkSettings = values.usdc && checkSettings({ ...settings, token: values.usdc })
const folder = resolve(target)

const artifact = build(resolve(values.build ?? join(root, 'cache/local-chain')))
const hashes = readJson('generated/poseidon.json')
const { verifiers } = readJson('generated/verifiers.json')
const generated = {
  hash2: hashes.poseidon2.creationCode,
  hash3: hashes.poseidon3.creationCode,
  depositVerifier: verifiers.deposit.creationCode,
  withdrawalVerifier: verifiers.withdrawal.creationCode,
  publicReturnVerifier: verifiers.publicReturn.creationCode,
}
const proxy = artifact('ERC1967Proxy')
if (Object.keys(proxy.deployedBytecode.immutableReferences ?? {}).length) {
  throw new Error('The proxy has fixed values')
}
const usdc = artifact('TestUsdc')
const runtime = await deployedCodes({ ...generated, testUsdc: usdc.bytecode.object })
if (!same(runtime.testUsdc, usdc.deployedBytecode.object)) {
  throw new Error('The test USDC leaves other code than the compiler says')
}

const entry = (creationCode, runtimeCode, more) => ({
  creationCodeSha256: sha256(creationCode),
  creationCodeKeccak256: keccak(creationCode),
  runtimeCodeKeccak256: keccak(runtimeCode),
  ...more,
  creationCode,
  runtimeCode,
})
/** Code for behind the proxy. It has zeros where the fixed values go, so deployed code has another hash. */
const release = (contract) =>
  entry(contract.bytecode.object, contract.deployedBytecode.object, {
    immutables: immutables(artifact, contract),
    selectors: contract.methodIdentifiers,
  })

const contracts = {}
for (const [name, code] of Object.entries(generated)) contracts[name] = entry(code, runtime[name])
contracts.testUsdc = entry(usdc.bytecode.object, runtime.testUsdc, {
  selectors: usdc.methodIdentifiers,
})
contracts.vaultCode = release(artifact('UpgradeableGaleonVault'))
// The vault itself is OpenZeppelin's proxy. Its code is the same for every vault.
contracts.vault = entry(proxy.bytecode.object, proxy.deployedBytecode.object)

mkdirSync(folder) // fails if it exists, so nothing is replaced
const write = (name, value) =>
  writeFileSync(join(folder, name), JSON.stringify(value, null, 2) + '\n')
write('contracts.json', {
  about: 'Test assets only. Not audited. Made by scripts/export-bundle.mjs. Never edit it by hand.',
  commit,
  settingsSha256: createHash('sha256')
    .update(readFileSync(join(root, 'local/settings.base-sepolia.json')))
    .digest('hex'),
  compiler: `Solidity ${COMPILER.version}, EVM version ${COMPILER.evmVersion}, optimizer on with ${COMPILER.optimizer.runs} runs`,
  contracts,
  releases: {
    2: { isRehearsal: true, ...release(artifact('RehearsalReleases', 'RehearsalRelease2')) },
    3: { isRehearsal: true, ...release(artifact('RehearsalReleases', 'RehearsalRelease3')) },
  },
})
write('GaleonVault.abi.json', readJson('abi/GaleonVault.json'))
write('TestUsdc.abi.json', usdc.abi)
write('settings.plain.json', checkSettings(settings))
if (forkSettings) write('settings.fork.json', forkSettings)
for (const name of COPIED) cpSync(join(root, 'local', name), join(folder, name))
for (const name of ['config.json', 'proofs.json']) {
  cpSync(join(root, 'test/vectors', name), join(folder, name))
}
console.log('Bundle written:', Object.keys(contracts).length, 'contracts, commit', commit ?? 'none')

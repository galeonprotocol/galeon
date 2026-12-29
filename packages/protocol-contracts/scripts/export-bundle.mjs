// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-043
//
// Writes everything needed to run the vault on a local chain into a new folder, without contract source:
//
//   node scripts/export-bundle.mjs <new folder> [--usdc <address>] [--build <folder>]
//
// It has the ABIs, the creation code of every contract with its hashes, the configuration file behind
// configId, and the files of local/. It builds in cache/local-chain unless told otherwise, so it doesn't
// touch the normal out/.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { keccak, rpc, same } from '../local/chain.mjs'
import { checkSettings } from '../local/deploy.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const PROXY = 'node_modules/@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol'
const COPIED = ['README.md', 'chain.mjs', 'deploy.mjs', 'local.mjs']
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))
const sha256 = (hex) =>
  createHash('sha256')
    .update(Buffer.from(hex.slice(2), 'hex'))
    .digest('hex')

function build(folder) {
  const args = ['--ast', '--out', join(folder, 'out'), '--cache-path', join(folder, 'cache')]
  execFileSync('forge', ['build', 'src', 'test/TestUsdc.sol', PROXY, ...args], {
    cwd: root,
    stdio: 'pipe', // an error shows what it caught
  })
  return (name) => JSON.parse(readFileSync(join(folder, `out/${name}.sol/${name}.json`), 'utf8'))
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

/** The X25519 public key of the private key made of 32 bytes 0x0a, which everyone knows. */
function testEncryptionKey() {
  const header = Buffer.from('302e020100300506032b656e04220420', 'hex')
  const key = Buffer.concat([header, Buffer.alloc(32, 0x0a)])
  const pair = createPrivateKey({ key, format: 'der', type: 'pkcs8' })
  const encoded = createPublicKey(pair).export({ format: 'der', type: 'spki' })
  return '0x' + encoded.subarray(-32).toString('hex')
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { usdc: { type: 'string' }, build: { type: 'string' } },
})
const [target] = positionals
if (!target) throw new Error('Name a new folder for the bundle')
const settings = {
  ...readJson('local/settings.plain.json'),
  approvalsEncryptionKey: testEncryptionKey(),
}
// The address isn't in this repository. Whoever exports takes it from the public list of its issuer.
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
const vault = artifact('UpgradeableGaleonVault')
const proxy = artifact('ERC1967Proxy')
if (Object.keys(proxy.deployedBytecode.immutableReferences ?? {}).length) {
  throw new Error('The proxy has fixed values')
}
const usdc = artifact('TestUsdc')
const runtime = await deployedCodes({ ...generated, testUsdc: usdc.bytecode.object })
if (!same(runtime.testUsdc, usdc.deployedBytecode.object)) {
  throw new Error('The test USDC leaves other code than the compiler says')
}

const contracts = {}
const add = (name, creationCode, runtimeCode, more) => {
  contracts[name] = {
    creationCodeSha256: sha256(creationCode),
    creationCodeKeccak256: keccak(creationCode),
    runtimeCodeKeccak256: keccak(runtimeCode),
    ...more,
    creationCode,
    runtimeCode,
  }
}
for (const [name, code] of Object.entries(generated)) add(name, code, runtime[name])
add('testUsdc', usdc.bytecode.object, runtime.testUsdc, { selectors: usdc.methodIdentifiers })
// Its code has zeros where the fixed values go, so the hash of the deployed code is another one.
add('vaultCode', vault.bytecode.object, vault.deployedBytecode.object, {
  immutables: immutables(artifact, vault),
  selectors: vault.methodIdentifiers,
})
// The vault itself is OpenZeppelin's proxy. Its code is the same for every vault.
add('vault', proxy.bytecode.object, proxy.deployedBytecode.object)

mkdirSync(folder) // fails if it exists, so nothing is replaced
const write = (name, value) =>
  writeFileSync(join(folder, name), JSON.stringify(value, null, 2) + '\n')
write('contracts.json', {
  about: 'Test assets only. Not audited. Made by scripts/export-bundle.mjs. Never edit it by hand.',
  compiler: 'Solidity 0.8.39, EVM version prague, optimizer on with 200 runs',
  contracts,
})
write('GaleonVault.abi.json', readJson('abi/GaleonVault.json'))
write('TestUsdc.abi.json', usdc.abi)
write('settings.plain.json', checkSettings(settings))
if (forkSettings) write('settings.fork.json', forkSettings)
for (const name of COPIED) cpSync(join(root, 'local', name), join(folder, name))
cpSync(join(root, 'test/vectors/config.json'), join(folder, 'config.json'))
console.log('Bundle written:', Object.keys(contracts).length, 'contracts')

// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-042
//
// Deploys the two hash contracts, the three verifiers, the vault's code and the vault, from the creation
// code in contracts.json. The vault is a proxy in front of that code, created and initialised in one
// transaction. Test assets only.
//
//   node deploy.mjs --settings settings.plain.json          simulates and sends nothing
//   node deploy.mjs --settings settings.plain.json --send   simulates, deploys, checks, writes the record
//   node deploy.mjs --settings settings.plain.json --check  checks what the record says is deployed
//
//   --rpc http://127.0.0.1:8545   the node
//   --out deployment.json         the record. A deployment never replaces an existing one
//
// This route only sends to anvil on 127.0.0.1, from an account that anvil holds. It takes no key. With
// `--network base-sepolia` it hands over to sepolia.mjs, which has its own rules and options.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import {
  createdAddress,
  decodeString,
  hex,
  isLocal,
  keccak,
  requireLocalAnvil,
  rpc,
  same,
  send,
  word,
} from './chain.mjs'
import { proofQuestions } from './known-proofs.mjs'
import { checkSettings, requireConfigId, ZERO } from './settings.mjs'

export { checkSettings }

const here = dirname(fileURLToPath(import.meta.url))

// Gas limits, the same in the simulation and in the real transactions.
const GAS = { hash2: 5e6, hash3: 5e6, vaultCode: 7e6 }
const OTHER_GAS = 3e6
const READ_GAS = 1e6

/** The number of the code in this folder. It isn't a setting. */
export const RELEASE = 1

/** Where a proxy keeps the address of its code, from ERC-1967. */
const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/**
 * What contracts.json has: the compiled contracts, later releases for a rehearsal, and the commit they come
 * from, which is null for a build with uncommitted changes. The hashes in the file must be those of its
 * code, so a damaged file is refused. They can't show that someone changed both. `sha256` is the hash of the
 * whole file.
 */
export function readBundle(folder = here) {
  const file = readFileSync(join(folder, 'contracts.json'))
  const bundle = { ...JSON.parse(file.toString('utf8')), sha256: sha256(file) }
  const releases = Object.entries(bundle.releases ?? {})
  for (const [name, contract] of [...Object.entries(bundle.contracts), ...releases]) {
    const bytes = Buffer.from(contract.creationCode.slice(2), 'hex')
    if (
      sha256(bytes) !== contract.creationCodeSha256 ||
      keccak(contract.creationCode) !== contract.creationCodeKeccak256 ||
      keccak(contract.runtimeCode) !== contract.runtimeCodeKeccak256
    ) {
      throw new Error('Refused: contracts.json has another hash than its code: ' + name)
    }
  }
  return bundle
}

export const readContracts = (folder) => readBundle(folder).contracts

// -------------------------------------------------------------------------------------------------
// Plan
// -------------------------------------------------------------------------------------------------

/** The values that never change, in the order of the struct that the code's constructor takes. */
export const fixedWords = (settings, at) =>
  [
    at.token,
    BigInt(settings.settingsMax),
    settings.version,
    settings.configId,
    at.hash2,
    at.hash3,
    at.depositVerifier,
    at.withdrawalVerifier,
    at.publicReturnVerifier,
  ]
    .map(word)
    .join('')

/** The proxy's constructor takes the address of the code and the first call to it, which is `initialize`. */
function proxyWords(settings, at, { selectors }) {
  const signature = 'initialize((uint256,uint256,address,bytes32,address),address)'
  const first = [
    BigInt(settings.cap),
    BigInt(settings.maxDeposit),
    settings.approvalsPublisher,
    settings.approvalsEncryptionKey,
    settings.settingsAdmin,
    settings.upgradeAdmin,
  ]
  const call = selectors[signature] + first.map(word).join('')
  const padded = call.padEnd(Math.ceil(call.length / 64) * 64, '0')
  return [at.vaultCode, 64, call.length / 2].map(word).join('') + padded
}

/** Checks the chain, and plans from the deployer's next nonce. */
export async function makePlan(url, settings, contracts) {
  requireConfigId(settings) // also when nobody called checkSettings
  const chainId = Number(await rpc(url, 'eth_chainId'))
  if (chainId !== settings.chainId) {
    throw new Error(`The settings are for chain ${settings.chainId}, and the node is on ${chainId}`)
  }
  if (settings.token === 'test' && !isLocal(url)) {
    throw new Error('Refused: the test USDC is for a chain on 127.0.0.1 only')
  }
  const nonce = Number(await rpc(url, 'eth_getTransactionCount', settings.deployer, 'latest'))
  return planFrom(settings, contracts, nonce)
}

/** What gets created, in order, and at which address, when the first transaction has this nonce. */
export function planFrom(settings, contracts, nonce) {
  const names = ['hash2', 'hash3', 'depositVerifier', 'withdrawalVerifier', 'publicReturnVerifier']
  if (settings.token === 'test') names.push('testUsdc')
  names.push('vaultCode', 'vault')
  const at = {}
  names.forEach((name, i) => (at[name] = createdAddress(settings.deployer, nonce + i)))
  at.token = at.testUsdc ?? settings.token
  const parameters = {
    vaultCode: fixedWords(settings, at),
    vault: proxyWords(settings, at, contracts.vaultCode),
  }
  const steps = names.map((name, i) => ({
    name,
    nonce: nonce + i,
    gas: GAS[name] ?? OTHER_GAS,
    data: contracts[name].creationCode + (parameters[name] ?? ''),
  }))
  return { settings, at, steps }
}

// -------------------------------------------------------------------------------------------------
// Checks, the same after the simulation and after the deployment
// -------------------------------------------------------------------------------------------------

/** The code from the local build, with the fixed values in the places the compiler left for them. */
export function vaultCode(contract, settings, at) {
  const values = {
    token: at.token,
    settingsMax: BigInt(settings.settingsMax),
    version: settings.version,
    configId: settings.configId,
    DEPOSIT_VERIFIER: at.depositVerifier,
    WITHDRAWAL_VERIFIER: at.withdrawalVerifier,
    PUBLIC_RETURN_VERIFIER: at.publicReturnVerifier,
    HASH_2: at.hash2,
    HASH_3: at.hash3,
    __self: at.vaultCode, // of the library: how the code notices a call without the proxy
  }
  const names = Object.keys(contract.immutables).sort()
  if (names.join() !== Object.keys(values).sort().join()) throw new Error('Other fixed values')
  const code = Buffer.from(contract.runtimeCode.slice(2), 'hex')
  for (const [name, places] of Object.entries(contract.immutables)) {
    for (const start of places) code.write(word(values[name]), start, 'hex')
  }
  return '0x' + code.toString('hex')
}

/**
 * Every read, with the answer it must give. A new vault has nothing in it. A setting, admin or release that
 * was changed after the deployment gives another answer, so the check names it. `plan.current` is the code
 * that the vault should run, if that isn't the first release.
 */
function reads({ settings, at, current }, contracts, block, isNew) {
  const vault = {
    implementation: current?.address ?? at.vaultCode,
    release: current?.release ?? RELEASE,
    token: at.token,
    settingsMax: BigInt(settings.settingsMax),
    version: settings.version,
    configId: settings.configId,
    depositVerifier: at.depositVerifier,
    withdrawalVerifier: at.withdrawalVerifier,
    publicReturnVerifier: at.publicReturnVerifier,
    hash2: at.hash2,
    hash3: at.hash3,
    deploymentBlock: block,
    cap: BigInt(settings.cap),
    maxDeposit: BigInt(settings.maxDeposit),
    approvalsPublisher: settings.approvalsPublisher,
    approvalsEncryptionKey: settings.approvalsEncryptionKey,
    settingsAdmin: settings.settingsAdmin,
    pendingSettingsAdmin: ZERO,
    upgradeAdmin: settings.upgradeAdmin,
    pendingUpgradeAdmin: ZERO,
    keystore: at.vault,
    adapter: ZERO,
    ...(isNew && { totalOwed: 0 }),
  }
  const list = Object.entries(vault).map(([name, value]) => ({
    name: 'vault ' + name,
    to: at.vault,
    data: '0x' + contracts.vaultCode.selectors[name + '()'],
    isRight: (answer) => same(answer, '0x' + word(value)),
  }))
  if (isNew) {
    list.push({
      name: 'vault summary',
      to: at.vault,
      data: '0x' + contracts.vaultCode.selectors['summary()'],
      isRight: (answer) => answer === '0x' + '0'.repeat(64 * 11),
    })
  }
  const token = (name, isRight) => ({
    name: 'token ' + name,
    to: at.token,
    data: '0x' + contracts.testUsdc.selectors[name + '()'],
    isRight,
  })
  list.push(token('symbol', (answer) => answer.length > 2 && decodeString(answer) === 'USDC'))
  list.push(token('decimals', (answer) => same(answer, '0x' + word(6))))
  list.push(...proofQuestions(at))
  return list
}

/** Compares the code of these steps with the local build. */
export function compareCodes(plan, contracts, codes, steps = plan.steps) {
  for (const { name } of steps) {
    const expected =
      name === 'vaultCode'
        ? vaultCode(contracts.vaultCode, plan.settings, plan.at)
        : contracts[name].runtimeCode
    if (!same(codes[name], expected)) throw new Error('Other code than the local build: ' + name)
  }
}

function compareReads(list, answers) {
  const wrong = list.filter((read, i) => !read.isRight(answers[i])).map((read) => read.name)
  if (wrong.length) throw new Error('Wrong answer: ' + wrong.join(', '))
}

/**
 * Creates everything and reads it back inside one call, so no transaction exists afterwards. The first
 * `done` steps of the plan are on the chain already.
 */
export async function simulate(url, plan, contracts, done = 0) {
  const last = Number(await rpc(url, 'eth_blockNumber'))
  const steps = plan.steps.slice(done)
  const creations = steps.map(({ data, gas }) => ({
    from: plan.settings.deployer,
    data,
    gas: hex(gas),
  }))
  const list = reads(plan, contracts, last + 1, true)
  const questions = list.map(({ to, data }) => ({ to, data, gas: hex(READ_GAS) }))
  const [block] = await rpc(
    url,
    'eth_simulateV1',
    {
      blockStateCalls: [
        { blockOverrides: { number: hex(last + 1) }, calls: [...creations, ...questions] },
      ],
    },
    hex(last)
  )
  block.calls.forEach((call, i) => {
    const name = steps[i]?.name ?? list[i - steps.length].name
    if (call.status !== '0x1') {
      throw new Error(`The simulation failed at ${name}: ${call.error?.message ?? 'no reason'}`)
    }
  })
  const codes = {}
  steps.forEach(({ name }, i) => (codes[name] = block.calls[i].returnData))
  compareCodes(plan, contracts, codes, steps)
  compareReads(
    list,
    block.calls.slice(steps.length).map((call) => call.returnData)
  )
  return steps.map(({ name }, i) => ({ name, gas: Number(block.calls[i].gasUsed) }))
}

/**
 * Reads all code and settings back from the chain. `isNew` also expects a vault without any call. With the
 * number of a block as `tag`, every machine behind one RPC address answers the same or not at all.
 */
export async function check(url, plan, contracts, block, isNew, tag = 'latest') {
  const codes = {}
  for (const { name } of plan.steps) {
    codes[name] = await rpc(url, 'eth_getCode', plan.at[name], tag)
  }
  compareCodes(plan, contracts, codes)
  // What the vault says about its own code comes from that code, so ask the chain too.
  const stored = await rpc(url, 'eth_getStorageAt', plan.at.vault, IMPLEMENTATION_SLOT, tag)
  const running = plan.current?.address ?? plan.at.vaultCode
  if (!same(stored, '0x' + word(running))) throw new Error('The vault runs other code')
  const list = reads(plan, contracts, block, isNew)
  const answers = []
  for (const { to, data } of list) answers.push(await rpc(url, 'eth_call', { to, data }, tag))
  compareReads(list, answers)
  return codes
}

// -------------------------------------------------------------------------------------------------
// Deployment
// -------------------------------------------------------------------------------------------------

/** What the record of a finished deployment says on every chain. */
export function recordOf(plan, block, codes, transactions) {
  const { testUsdc: _, ...addresses } = plan.at
  const { settings } = plan
  return {
    chainId: settings.chainId,
    addresses,
    tokenIsTest: settings.token === 'test',
    configId: settings.configId,
    version: settings.version,
    release: RELEASE,
    deploymentBlock: block,
    settingsMax: settings.settingsMax,
    cap: settings.cap,
    maxDeposit: settings.maxDeposit,
    approvalsPublisher: settings.approvalsPublisher,
    approvalsEncryptionKey: settings.approvalsEncryptionKey,
    settingsAdmin: settings.settingsAdmin,
    upgradeAdmin: settings.upgradeAdmin,
    deployer: settings.deployer,
    codeHashes: Object.fromEntries(
      Object.keys(addresses).map((name) => [name, keccak(codes[name])])
    ),
    transactions,
  }
}

/** Simulates, sends, checks, and returns the record of the deployment. */
export async function deploy(url, settings, contracts, commit = null) {
  await requireLocalAnvil(url)
  const plan = await makePlan(url, settings, contracts)
  await simulate(url, plan, contracts)
  const transactions = {}
  let block
  for (const { name, nonce, gas, data } of plan.steps) {
    const from = settings.deployer
    const receipt = await send(url, { from, nonce: hex(nonce), gas: hex(gas), data })
    if (!same(receipt.contractAddress, plan.at[name])) throw new Error('Other address: ' + name)
    transactions[name] = receipt.transactionHash
    block = Number(receipt.blockNumber)
  }
  const codes = await check(url, plan, contracts, block, true)
  codes.token = await rpc(url, 'eth_getCode', plan.at.token, 'latest')
  const about = 'A deployment on a local chain. Test assets only.'
  return { about, commit, ...recordOf(plan, block, codes, transactions) }
}

/** Compares the code at an address with the local build of a release. */
async function compareRelease(
  url,
  { release, address },
  { settings, at, contracts, releases, tag }
) {
  const build = release === RELEASE ? contracts.vaultCode : releases[release]
  if (!build) throw new Error('contracts.json has no code for release ' + release)
  const code = await rpc(url, 'eth_getCode', address, tag)
  if (!same(code, vaultCode(build, settings, { ...at, vaultCode: address }))) {
    throw new Error('Other code than the local build: release ' + release)
  }
}

/**
 * The code that the vault runs. The record must name its address, and the vault itself says which release it is.
 * The code is compared with the build of that release, so the record can't pass other code off as a known one.
 */
async function runningCode(url, record, build) {
  const { contracts, tag } = build
  const { vault, vaultCode: first } = record.addresses
  const stored = await rpc(url, 'eth_getStorageAt', vault, IMPLEMENTATION_SLOT, tag)
  const known = [{ release: RELEASE, address: first }, ...(record.upgrades ?? [])]
  const found = known.find((code) => same(stored, '0x' + word(code.address)))
  if (!found) throw new Error('The vault runs other code')
  const data = '0x' + contracts.vaultCode.selectors['release()']
  const release = Number(await rpc(url, 'eth_call', { to: vault, data }, tag))
  const current = { release, address: found.address }
  await compareRelease(url, current, build)
  if (found.release !== release) {
    throw new Error('The record has another release for the code of the vault, which is ' + release)
  }
  return current
}

/**
 * Each upgrade in the record: the deployer's nonce gives its address, and the code there and its transaction are
 * compared. Returns those that the vault doesn't run and that have no transaction on the chain. Another
 * transaction with the same nonce can have left other code at such an address, so there is nothing to compare.
 */
async function compareUpgrades(url, record, build, current) {
  const notCompared = []
  for (const { release, address, nonce, attempts } of record.upgrades ?? []) {
    if (!same(address, createdAddress(record.deployer, nonce))) {
      throw new Error('The record has another address for release ' + release)
    }
    const receipts = []
    for (const hash of attempts) {
      const receipt = await rpc(url, 'eth_getTransactionReceipt', hash)
      if (receipt) receipts.push(receipt)
    }
    if (!same(address, current.address) && release !== current.release) {
      if (!receipts.length) {
        notCompared.push({ release, address })
        continue
      }
      // A creation that failed left no code.
      if ((await rpc(url, 'eth_getCode', address, build.tag)) === '0x') continue
    }
    await compareRelease(url, { release, address }, build)
    if (!receipts.some((receipt) => same(receipt.contractAddress, address))) {
      throw new Error('The record has another transaction: release ' + release)
    }
  }
  return notCompared
}

/**
 * The deployer in the record sent each transaction, and each one created its contract. The vault's is in the
 * recorded block.
 */
async function compareTransactions(url, record) {
  for (const name of Object.keys(record.addresses)) {
    if (name === 'token' && !record.tokenIsTest) continue
    const hash = record.transactions?.[name === 'token' ? 'testUsdc' : name]
    const receipt = hash && (await rpc(url, 'eth_getTransactionReceipt', hash))
    if (receipt?.status !== '0x1' || !same(receipt.contractAddress, record.addresses[name])) {
      throw new Error('The record has another transaction: ' + name)
    }
    if (!same(receipt.from, record.deployer)) {
      throw new Error('Another account than the deployer in the record created ' + name)
    }
    if (name === 'vault' && Number(receipt.blockNumber) !== record.deploymentBlock) {
      throw new Error('The record has another deploymentBlock')
    }
  }
}

/**
 * Checks a recorded deployment again, also after the vault has been used or upgraded. `now` has the settings
 * that an admin has changed since, with their new values. Returns the code that the vault runs, and the upgrades
 * in the record that weren't compared.
 */
export async function checkRecord(url, settings, contracts, record, options = {}) {
  const { now = {}, releases = {}, tag = 'latest' } = options
  const chainId = Number(await rpc(url, 'eth_chainId'))
  for (const [name, value] of Object.entries({ chainId, ...settings })) {
    if (name === 'token') continue
    if (!same(value, record[name])) throw new Error('The record has another ' + name)
  }
  if (record.chainId !== chainId) throw new Error('The record is for another chain')
  if (record.release !== RELEASE) throw new Error('The record has another release')
  if (record.tokenIsTest !== (settings.token === 'test')) throw new Error('Another kind of token')
  if (!record.tokenIsTest && !same(record.addresses.token, settings.token)) {
    throw new Error('The record has another token')
  }
  const at = { ...record.addresses }
  if (record.tokenIsTest) at.testUsdc = at.token
  const steps = Object.keys(at)
    .filter((name) => name !== 'token')
    .map((name) => ({ name }))
  const build = { settings, at, contracts, releases, tag }
  const current = await runningCode(url, record, build)
  const notCompared = await compareUpgrades(url, record, build, current)
  const plan = { settings: { ...settings, ...now }, at, steps, current }
  const codes = await check(url, plan, contracts, record.deploymentBlock, false, tag)
  codes.token = await rpc(url, 'eth_getCode', at.token, tag)
  // Every contract has its hash in the record, and the record has no other hash.
  const hashes = record.codeHashes ?? {}
  for (const name of new Set([...Object.keys(record.addresses), ...Object.keys(hashes)])) {
    if (!codes[name] || !same(hashes[name], keccak(codes[name]))) {
      throw new Error('The record has another code hash: ' + name)
    }
  }
  await compareTransactions(url, record)
  return { ...current, notCompared }
}

async function main() {
  if (process.argv.some((value) => /^--network(=|$)/.test(value))) {
    const sepolia = await import('./sepolia.mjs')
    return sepolia.main(process.argv.slice(2))
  }
  const { values } = parseArgs({
    options: {
      settings: { type: 'string' },
      rpc: { type: 'string', default: 'http://127.0.0.1:8545' },
      out: { type: 'string', default: 'deployment.json' },
      send: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
    },
  })
  if (!values.settings) throw new Error('Name a settings file with --settings')
  if (values.send && values.check) throw new Error('Choose --send or --check')
  const settings = checkSettings(JSON.parse(readFileSync(values.settings, 'utf8')))
  const { contracts, commit } = readBundle()
  if (values.check) {
    await checkRecord(values.rpc, settings, contracts, JSON.parse(readFileSync(values.out, 'utf8')))
    console.log(
      'Checked: the code of every contract and its hash, every transaction, setting and admin of the vault, a real proof for each verifier, and the token'
    )
  } else if (values.send) {
    if (existsSync(values.out)) throw new Error(values.out + ' already exists')
    const record = await deploy(values.rpc, settings, contracts, commit)
    writeFileSync(values.out, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' })
    console.log('Deployed and checked. Vault:', record.addresses.vault)
    console.log('Its code, release', record.release + ':', record.addresses.vaultCode)
  } else {
    const plan = await makePlan(values.rpc, settings, contracts)
    const gas = await simulate(values.rpc, plan, contracts)
    for (const step of gas) console.log(step.name.padEnd(22), plan.at[step.name], step.gas, 'gas')
    console.log('Simulated and checked. Nothing was sent. Add --send to deploy')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

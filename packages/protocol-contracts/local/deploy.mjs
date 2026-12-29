// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-042
//
// Deploys the two hash contracts, the three verifiers and the vault, from the creation code in
// contracts.json. Test assets only.
//
//   node deploy.mjs --settings settings.plain.json          simulates and sends nothing
//   node deploy.mjs --settings settings.plain.json --send   simulates, deploys, checks, writes the record
//   node deploy.mjs --settings settings.plain.json --check  checks what the record says is deployed
//
//   --rpc http://127.0.0.1:8545   the node
//   --out deployment.json         the record. A deployment never replaces an existing one
//
// This version only sends to anvil on 127.0.0.1, from an account that anvil holds. It takes no key.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import {
  createdAddress,
  decodeString,
  isLocal,
  keccak,
  requireLocalAnvil,
  rpc,
  same,
  send,
  word,
} from './chain.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const WORD = /^0x[0-9a-f]{64}$/
const ZERO = '0x' + '0'.repeat(40)

// Gas limits, the same in the simulation and in the real transactions.
const GAS = { hash2: 5e6, hash3: 5e6, vault: 7e6 }
const OTHER_GAS = 3e6
const READ_GAS = 1e6

export const readContracts = (folder = here) =>
  JSON.parse(readFileSync(join(folder, 'contracts.json'), 'utf8')).contracts

const FORMAT = {
  chainId: (value) => Number.isSafeInteger(value) && value > 0,
  deployer: (value) => ADDRESS.test(value) && !same(value, ZERO),
  token: (value) => value === 'test' || (ADDRESS.test(value) && !same(value, ZERO)),
  cap: (value) => /^[1-9][0-9]*$/.test(value) && BigInt(value) < 2n ** 128n,
  version: (value) => Number.isSafeInteger(value) && value > 0,
  configId: (value) => WORD.test(value) && BigInt(value) !== 0n,
  approvalsPublisher: (value) => ADDRESS.test(value) && !same(value, ZERO),
  approvalsEncryptionKey: (value) => WORD.test(value) && BigInt(value) !== 0n,
}

/**
 * The configuration file is with the test values in the workspace, and next to this one in a bundle. The
 * workspace comes first, so a stray `local/config.json` never counts.
 */
const CONFIG_FILES = [join(here, '../test/vectors/config.json'), join(here, 'config.json')]

/**
 * Refuses any `configId` that isn't the Keccak-256 of the exact bytes of the configuration file. It can't
 * notice when the file and the setting are changed together.
 */
function requireConfigId({ configId }) {
  const path = CONFIG_FILES.find(existsSync)
  if (!path) throw new Error('The configuration file config.json is missing')
  const found = keccak('0x' + readFileSync(path).toString('hex'))
  if (!same(configId, found)) {
    throw new Error(`Refused: configId is ${configId}, and the hash of config.json is ${found}`)
  }
}

/** Refuses a missing, wrong or unknown setting. An unknown one could be something private. */
export function checkSettings(settings) {
  for (const name of Object.keys(settings)) {
    if (!Object.hasOwn(FORMAT, name)) throw new Error('Unknown setting: ' + name)
  }
  for (const [name, isRight] of Object.entries(FORMAT)) {
    if (!isRight(settings[name])) throw new Error('Wrong or missing setting: ' + name)
  }
  requireConfigId(settings)
  return settings
}

// -------------------------------------------------------------------------------------------------
// Plan
// -------------------------------------------------------------------------------------------------

/** The vault's constructor takes one struct of eleven words, in this order. */
const constructorWords = (settings, at) =>
  [
    at.token,
    BigInt(settings.cap),
    settings.version,
    settings.configId,
    settings.approvalsPublisher,
    settings.approvalsEncryptionKey,
    at.hash2,
    at.hash3,
    at.depositVerifier,
    at.withdrawalVerifier,
    at.publicReturnVerifier,
  ]
    .map(word)
    .join('')

/** What gets created, in order, and at which address. */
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
  const names = ['hash2', 'hash3', 'depositVerifier', 'withdrawalVerifier', 'publicReturnVerifier']
  if (settings.token === 'test') names.push('testUsdc')
  names.push('vault')
  const at = {}
  names.forEach((name, i) => (at[name] = createdAddress(settings.deployer, nonce + i)))
  at.token = at.testUsdc ?? settings.token
  const steps = names.map((name, i) => ({
    name,
    nonce: nonce + i,
    gas: GAS[name] ?? OTHER_GAS,
    data: contracts[name].creationCode + (name === 'vault' ? constructorWords(settings, at) : ''),
  }))
  return { settings, at, steps }
}

// -------------------------------------------------------------------------------------------------
// Checks, the same after the simulation and after the deployment
// -------------------------------------------------------------------------------------------------

/** The vault's code from the local build, with the settings in the places the compiler left for them. */
function vaultCode(contract, settings, at, block) {
  const values = {
    token: at.token,
    cap: BigInt(settings.cap),
    version: settings.version,
    configId: settings.configId,
    approvalsPublisher: settings.approvalsPublisher,
    approvalsEncryptionKey: settings.approvalsEncryptionKey,
    deploymentBlock: block,
    DEPOSIT_VERIFIER: at.depositVerifier,
    WITHDRAWAL_VERIFIER: at.withdrawalVerifier,
    PUBLIC_RETURN_VERIFIER: at.publicReturnVerifier,
    HASH_2: at.hash2,
    HASH_3: at.hash3,
  }
  const names = Object.keys(contract.immutables).sort()
  if (names.join() !== Object.keys(values).sort().join()) throw new Error('Other fixed settings')
  const code = Buffer.from(contract.runtimeCode.slice(2), 'hex')
  for (const [name, places] of Object.entries(contract.immutables)) {
    for (const start of places) code.write(word(values[name]), start, 'hex')
  }
  return '0x' + code.toString('hex')
}

/** Every read, with the answer it must give. A new vault has nothing in it. */
function reads({ settings, at }, contracts, block, isNew) {
  const vault = {
    token: at.token,
    cap: BigInt(settings.cap),
    version: settings.version,
    configId: settings.configId,
    approvalsPublisher: settings.approvalsPublisher,
    approvalsEncryptionKey: settings.approvalsEncryptionKey,
    deploymentBlock: block,
    keystore: at.vault,
    adapter: ZERO,
    ...(isNew && { totalOwed: 0 }),
  }
  const list = Object.entries(vault).map(([name, value]) => ({
    name: 'vault ' + name,
    to: at.vault,
    data: '0x' + contracts.vault.selectors[name + '()'],
    isRight: (answer) => same(answer, '0x' + word(value)),
  }))
  if (isNew) {
    list.push({
      name: 'vault summary',
      to: at.vault,
      data: '0x' + contracts.vault.selectors['summary()'],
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
  return list
}

function compareCodes(plan, contracts, block, codes) {
  for (const { name } of plan.steps) {
    const expected =
      name === 'vault'
        ? vaultCode(contracts.vault, plan.settings, plan.at, block)
        : contracts[name].runtimeCode
    if (!same(codes[name], expected)) throw new Error('Other code than the local build: ' + name)
  }
}

function compareReads(list, answers) {
  list.forEach((read, i) => {
    if (!read.isRight(answers[i])) throw new Error('Wrong answer: ' + read.name)
  })
}

/** Creates everything and reads it back inside one call, so no transaction exists afterwards. */
export async function simulate(url, plan, contracts) {
  const next = Number(await rpc(url, 'eth_blockNumber')) + 1
  const hex = (value) => '0x' + value.toString(16)
  const creations = plan.steps.map(({ data, gas }) => ({
    from: plan.settings.deployer,
    data,
    gas: hex(gas),
  }))
  const list = reads(plan, contracts, next, true)
  const questions = list.map(({ to, data }) => ({ to, data, gas: hex(READ_GAS) }))
  const [block] = await rpc(
    url,
    'eth_simulateV1',
    {
      blockStateCalls: [
        { blockOverrides: { number: hex(next) }, calls: [...creations, ...questions] },
      ],
    },
    'latest'
  )
  block.calls.forEach((call, i) => {
    const name = plan.steps[i]?.name ?? list[i - plan.steps.length].name
    if (call.status !== '0x1') {
      throw new Error(`The simulation failed at ${name}: ${call.error?.message ?? 'no reason'}`)
    }
  })
  const codes = {}
  plan.steps.forEach(({ name }, i) => (codes[name] = block.calls[i].returnData))
  compareCodes(plan, contracts, next, codes)
  compareReads(
    list,
    block.calls.slice(plan.steps.length).map((call) => call.returnData)
  )
  return plan.steps.map(({ name }, i) => ({ name, gas: Number(block.calls[i].gasUsed) }))
}

/** Reads all code and settings back from the chain. `isNew` also expects a vault without any call. */
export async function check(url, plan, contracts, block, isNew) {
  const codes = {}
  for (const { name } of plan.steps) {
    codes[name] = await rpc(url, 'eth_getCode', plan.at[name], 'latest')
  }
  compareCodes(plan, contracts, block, codes)
  const list = reads(plan, contracts, block, isNew)
  const answers = []
  for (const { to, data } of list) answers.push(await rpc(url, 'eth_call', { to, data }, 'latest'))
  compareReads(list, answers)
  return codes
}

// -------------------------------------------------------------------------------------------------
// Deployment
// -------------------------------------------------------------------------------------------------

/** Simulates, sends, checks, and returns the record of the deployment. */
export async function deploy(url, settings, contracts) {
  await requireLocalAnvil(url)
  const plan = await makePlan(url, settings, contracts)
  await simulate(url, plan, contracts)
  const hex = (value) => '0x' + value.toString(16)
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
  const { testUsdc: _, ...addresses } = plan.at
  const { chainId, deployer, configId, version, cap } = settings
  return {
    about: 'A deployment on a local chain. Test assets only.',
    chainId,
    addresses,
    tokenIsTest: settings.token === 'test',
    configId,
    version,
    deploymentBlock: block,
    cap,
    approvalsPublisher: settings.approvalsPublisher,
    approvalsEncryptionKey: settings.approvalsEncryptionKey,
    deployer,
    codeHashes: Object.fromEntries(
      Object.keys(addresses).map((name) => [name, keccak(codes[name])])
    ),
    transactions,
  }
}

/** Checks a recorded deployment again, also after the vault has been used. */
export async function checkRecord(url, settings, contracts, record) {
  const chainId = Number(await rpc(url, 'eth_chainId'))
  for (const [name, value] of Object.entries({ chainId, ...settings })) {
    if (name === 'token') continue
    if (!same(value, record[name])) throw new Error('The record has another ' + name)
  }
  if (record.chainId !== chainId) throw new Error('The record is for another chain')
  if (record.tokenIsTest !== (settings.token === 'test')) throw new Error('Another kind of token')
  if (!record.tokenIsTest && !same(record.addresses.token, settings.token)) {
    throw new Error('The record has another token')
  }
  const at = { ...record.addresses }
  if (record.tokenIsTest) at.testUsdc = at.token
  const steps = Object.keys(at)
    .filter((name) => name !== 'token')
    .map((name) => ({ name }))
  await check(url, { settings, at, steps }, contracts, record.deploymentBlock, false)
}

async function main() {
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
  const contracts = readContracts()
  if (values.check) {
    await checkRecord(values.rpc, settings, contracts, JSON.parse(readFileSync(values.out, 'utf8')))
    console.log('Checked: the code of every contract, every setting of the vault, and the token')
  } else if (values.send) {
    if (existsSync(values.out)) throw new Error(values.out + ' already exists')
    const record = await deploy(values.rpc, settings, contracts)
    writeFileSync(values.out, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' })
    console.log('Deployed and checked. Vault:', record.addresses.vault)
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

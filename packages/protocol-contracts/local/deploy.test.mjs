// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-045
//
// The deployment on an empty anvil with the code of the current build, and what it must refuse. It writes
// only in a new folder of cache/. Run it with `pnpm local:test`.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { isLocal, keccak, requireLocalAnvil, rpc } from './chain.mjs'
import {
  check,
  checkRecord,
  checkSettings,
  deploy,
  makePlan,
  readContracts,
  simulate,
} from './deploy.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const PORT = 18645
const URL_ = 'http://127.0.0.1:' + PORT
let work, folder, settings, contracts, anvil, snapshot

before(async () => {
  mkdirSync(join(root, 'cache'), { recursive: true })
  work = mkdtempSync(join(root, 'cache/local-test-'))
  folder = join(work, 'bundle')
  execFileSync('node', [
    join(root, 'scripts/export-bundle.mjs'),
    folder,
    '--build',
    join(work, 'build'),
  ])
  contracts = readContracts(folder)
  settings = JSON.parse(readFileSync(join(folder, 'settings.plain.json'), 'utf8'))
  const args = ['--port', String(PORT), '--network', 'base', '--chain-id', '84532']
  anvil = spawn('anvil', args, { stdio: 'ignore' })
  for (let i = 0; i < 100; i++) {
    try {
      snapshot = await rpc(URL_, 'evm_snapshot')
      return
    } catch {
      await new Promise((next) => setTimeout(next, 100))
    }
  }
  throw new Error('anvil did not start')
})

after(() => {
  anvil?.kill()
  if (work) rmSync(work, { recursive: true, force: true })
})

beforeEach(async () => {
  await rpc(URL_, 'evm_revert', snapshot)
  snapshot = await rpc(URL_, 'evm_snapshot')
})

const nonce = async () =>
  Number(await rpc(URL_, 'eth_getTransactionCount', settings.deployer, 'latest'))
const copy = (value) => JSON.parse(JSON.stringify(value))
const cli = (...args) =>
  execFileSync('node', [join(folder, 'deploy.mjs'), '--rpc', URL_, ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
  })

test('without --send it only simulates', async () => {
  const out = join(work, 'simulated.json')
  const text = cli('--settings', join(folder, 'settings.plain.json'), '--out', out)
  assert.match(text, /Nothing was sent/)
  assert.equal(await nonce(), 0)
  assert.equal(Number(await rpc(URL_, 'eth_blockNumber')), 0)
  assert.equal(existsSync(out), false)
})

test('--send deploys, checks and writes the record, which --check accepts', async () => {
  const out = join(work, 'sent.json')
  const args = ['--settings', join(folder, 'settings.plain.json'), '--out', out]
  cli(...args, '--send')
  const record = JSON.parse(readFileSync(out, 'utf8'))
  assert.equal(record.chainId, 84532)
  assert.equal(record.configId, settings.configId)
  assert.equal(record.version, 1)
  assert.equal(record.deploymentBlock, 7)
  assert.equal(record.tokenIsTest, true)
  assert.deepEqual(Object.keys(record.codeHashes), Object.keys(record.addresses))
  for (const [name, address] of Object.entries(record.addresses)) {
    const code = await rpc(URL_, 'eth_getCode', address, 'latest')
    assert.equal(record.codeHashes[name], keccak(code), name)
  }
  assert.match(cli(...args, '--check'), /Checked/)

  // A second deployment doesn't replace the record, and sends nothing.
  const count = await nonce()
  assert.throws(() => cli(...args, '--send'), /already exists/)
  assert.equal(await nonce(), count)
})

test('the simulation predicts the addresses and works from any nonce', async () => {
  await rpc(URL_, 'anvil_setNonce', settings.deployer, '0x6e13')
  const plan = await makePlan(URL_, settings, contracts)
  await simulate(URL_, plan, contracts)
  const { addresses } = await deploy(URL_, settings, contracts)
  for (const [name, address] of Object.entries(addresses)) assert.equal(address, plan.at[name])
})

test('it takes a token that already exists', async () => {
  const first = await deploy(URL_, settings, contracts)
  const existing = { ...settings, token: first.addresses.token }
  const second = await deploy(URL_, existing, contracts)
  assert.equal(second.tokenIsTest, false)
  assert.equal(second.addresses.token, first.addresses.token)
  await checkRecord(URL_, existing, contracts, second)
})

test('it refuses a token that is not a USDC with six decimals', async () => {
  const { addresses } = await deploy(URL_, settings, contracts)
  const wrong = { ...settings, token: addresses.hash2 }
  await assert.rejects(deploy(URL_, wrong, contracts), /simulation failed at token symbol/)
  await assert.rejects(
    deploy(URL_, { ...settings, token: '0x' + '12'.repeat(20) }, contracts),
    /simulation failed at vault/
  )
})

test('it only sends to 127.0.0.1', async () => {
  for (const url of [
    'http://localhost:' + PORT,
    'http://0.0.0.0:' + PORT,
    'http://[::1]:' + PORT,
    'https://127.0.0.1:' + PORT,
    'https://sepolia.base.org',
    'http://127.0.0.1.example.com',
    'http://127.0.0.1@example.com',
  ]) {
    assert.equal(isLocal(url), false, url)
    await assert.rejects(deploy(url, settings, contracts), /only sends to anvil/)
  }
  assert.equal(await nonce(), 0)
})

test('it does not send to another kind of node on 127.0.0.1', async () => {
  const methods = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => (body += part))
    request.on('end', () => {
      methods.push(JSON.parse(body).method)
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'Geth/v1.0.0' }))
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  try {
    const url = 'http://127.0.0.1:' + server.address().port
    await assert.rejects(requireLocalAnvil(url), /is not anvil/)
    await assert.rejects(deploy(url, settings, contracts), /is not anvil/)
    assert.deepEqual([...new Set(methods)], ['web3_clientVersion'])
  } finally {
    server.close()
  }
})

test('the test USDC stays on 127.0.0.1, also in a simulation', async () => {
  const plan = makePlan('http://localhost:' + PORT, settings, contracts)
  await assert.rejects(plan, /test USDC is for a chain on 127.0.0.1 only/)
})

test('it refuses wrong, missing and unknown settings', async () => {
  assert.throws(() => checkSettings({ ...settings, privateKey: '0x00' }), /Unknown setting/)
  for (const name of Object.keys(settings)) {
    const { [name]: _, ...rest } = settings
    assert.throws(() => checkSettings(rest), new RegExp('setting: ' + name))
  }
  for (const wrong of [
    { cap: '0' },
    { cap: String(2n ** 128n) },
    { version: 0 },
    { token: '0x' + '0'.repeat(40) },
    { configId: '0x' + '0'.repeat(64) },
    { approvalsPublisher: '0x' + '0'.repeat(40) },
    { approvalsEncryptionKey: '0x' + '0'.repeat(64) },
  ]) {
    assert.throws(() => checkSettings({ ...settings, ...wrong }), /Wrong or missing/)
  }
  await assert.rejects(deploy(URL_, { ...settings, chainId: 8453 }, contracts), /for chain 8453/)
})

test('it only deploys the configId that it calculates from config.json', async () => {
  const other = { ...settings, configId: '0x' + '11'.repeat(32) }
  assert.throws(() => checkSettings(other), /Refused: configId is 0x11/)
  await assert.rejects(makePlan(URL_, other, contracts), /Refused: configId/)
  await assert.rejects(deploy(URL_, other, contracts), /Refused: configId/)

  // The bundle uses its own copy of the file. One more byte is another configuration.
  const file = join(folder, 'config.json')
  const bytes = readFileSync(file)
  assert.deepEqual(bytes, readFileSync(join(root, 'test/vectors/config.json')))
  const wrong = join(work, 'other-settings.json')
  writeFileSync(wrong, JSON.stringify(other))
  const right = join(folder, 'settings.plain.json')
  const out = join(work, 'refused.json')
  try {
    for (const option of ['--send', '--check']) {
      assert.throws(() => cli('--settings', wrong, '--out', out, option), /Refused: configId/)
    }
    writeFileSync(file, Buffer.concat([bytes, Buffer.from('\n')]))
    assert.throws(() => cli('--settings', right, '--out', out, '--send'), /Refused: configId/)

    // As in the workspace, ../test/vectors/config.json comes first, and the wrong file doesn't count.
    mkdirSync(join(work, 'test/vectors'), { recursive: true })
    writeFileSync(join(work, 'test/vectors/config.json'), bytes)
    assert.match(cli('--settings', right, '--out', out), /Nothing was sent/)
  } finally {
    writeFileSync(file, bytes)
    rmSync(join(work, 'test'), { recursive: true, force: true })
  }
  assert.equal(existsSync(out), false)
  assert.equal(await nonce(), 0)
})

test('the simulation notices other code before anything is sent', async () => {
  const swapped = copy(contracts)
  swapped.depositVerifier = contracts.withdrawalVerifier
  swapped.withdrawalVerifier = contracts.depositVerifier
  await assert.rejects(deploy(URL_, settings, swapped), /simulation failed at vault/)

  for (const name of ['hash2', 'publicReturnVerifier', 'vault']) {
    const other = copy(contracts)
    const last = other[name].runtimeCode.endsWith('0') ? '1' : '0'
    other[name].runtimeCode = other[name].runtimeCode.slice(0, -1) + last
    await assert.rejects(deploy(URL_, settings, other), /Other code than the local build/)
  }
  assert.equal(await nonce(), 0)
})

test('the check notices changed code, and any setting that differs', async () => {
  const record = await deploy(URL_, settings, contracts)
  const { vault } = record.addresses
  const plan = {
    settings,
    at: { ...record.addresses, testUsdc: record.addresses.token },
    steps: Object.keys(contracts).map((name) => ({ name })),
  }
  await check(URL_, plan, contracts, record.deploymentBlock, true)
  for (const change of [
    { cap: '10000000001' },
    { version: 2 },
    { configId: '0x' + '11'.repeat(32) },
    { approvalsPublisher: settings.deployer },
    { approvalsEncryptionKey: '0x' + '22'.repeat(32) },
  ]) {
    const other = { ...plan, settings: { ...settings, ...change } }
    await assert.rejects(check(URL_, other, contracts, record.deploymentBlock, true), /Other code/)
    await assert.rejects(
      checkRecord(URL_, { ...settings, ...change }, contracts, record),
      /The record has another/
    )
  }
  await assert.rejects(check(URL_, plan, contracts, record.deploymentBlock + 1, true), /Other code/)

  // The code holds the addresses of the verifiers, so it shows which ones the vault uses.
  const { depositVerifier, withdrawalVerifier } = plan.at
  const crossed = { depositVerifier: withdrawalVerifier, withdrawalVerifier: depositVerifier }
  await assert.rejects(
    check(
      URL_,
      { ...plan, at: { ...plan.at, ...crossed } },
      contracts,
      record.deploymentBlock,
      true
    ),
    /Other code/
  )

  const code = await rpc(URL_, 'eth_getCode', vault, 'latest')
  await rpc(URL_, 'anvil_setCode', vault, code.slice(0, -2) + '00')
  await assert.rejects(checkRecord(URL_, settings, contracts, record), /local build: vault/)
})

test('the bundle has the exported ABI, matching hashes and no contract source', () => {
  const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
  assert.deepEqual(
    read(join(folder, 'GaleonVault.abi.json')),
    read(join(root, 'abi/GaleonVault.json'))
  )
  for (const [name, contract] of Object.entries(contracts)) {
    assert.equal(contract.creationCodeKeccak256, keccak(contract.creationCode), name)
    assert.equal(contract.runtimeCodeKeccak256, keccak(contract.runtimeCode), name)
  }
  const names = ['hash2', 'hash3', 'depositVerifier', 'withdrawalVerifier', 'publicReturnVerifier']
  assert.deepEqual(Object.keys(contracts), [...names, 'testUsdc', 'vault'])
  assert.equal(/pragma solidity/.test(readFileSync(join(folder, 'contracts.json'), 'utf8')), false)
  // It never replaces a folder.
  const again = () =>
    execFileSync(
      'node',
      [join(root, 'scripts/export-bundle.mjs'), folder, '--build', join(work, 'build')],
      {
        stdio: 'pipe',
      }
    )
  assert.throws(again, /EEXIST/)
})

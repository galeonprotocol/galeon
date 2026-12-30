// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-045
//
// The deployment on an empty anvil with the code of the current build, and what it must refuse. It writes
// only in a new folder of cache/. Run it with `pnpm local:test`.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { basename, join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { isLocal, keccak, requireLocalAnvil, rpc, send, word } from './chain.mjs'
import {
  check,
  checkRecord,
  checkSettings,
  deploy,
  makePlan,
  readContracts,
  simulate,
} from './deploy.mjs'
import { startAnvil, startProxy } from './test-copy.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
let PORT, URL_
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
    '--allow-changes',
  ])
  contracts = readContracts(folder)
  settings = JSON.parse(readFileSync(join(folder, 'settings.plain.json'), 'utf8'))
  anvil = await startAnvil('--network', 'base')
  URL_ = anvil.url
  PORT = new URL(URL_).port
  snapshot = await rpc(URL_, 'evm_snapshot')
})

after(() => {
  anvil?.stop()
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
  assert.equal(record.release, 1)
  assert.equal(record.deploymentBlock, 8) // of the vault, one after its code
  assert.equal(record.tokenIsTest, true)
  assert.deepEqual(Object.keys(record.codeHashes), Object.keys(record.addresses))
  for (const [name, address] of Object.entries(record.addresses)) {
    const code = await rpc(URL_, 'eth_getCode', address, 'latest')
    assert.equal(record.codeHashes[name], keccak(code), name)
  }
  assert.notEqual(record.codeHashes.vault, record.codeHashes.vaultCode)
  assert.equal(record.codeHashes.vault, contracts.vault.runtimeCodeKeccak256)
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
    /simulation failed at vaultCode/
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
    { settingsMax: '0' },
    { settingsMax: String(2n ** 128n) },
    { cap: '-1' },
    { cap: '01' },
    { maxDeposit: '1.5' },
    { settingsAdmin: '0x' + '0'.repeat(40) },
    { upgradeAdmin: '0x' + '0'.repeat(40) },
    { version: 0 },
    { token: '0x' + '0'.repeat(40) },
    { configId: '0x' + '0'.repeat(64) },
    { approvalsPublisher: '0x' },
    { approvalsEncryptionKey: '0x' + '0'.repeat(64) },
  ]) {
    assert.throws(() => checkSettings({ ...settings, ...wrong }), /Wrong or missing/)
  }
  for (const name of ['cap', 'maxDeposit']) {
    const wrong = { ...settings, [name]: String(BigInt(settings.settingsMax) + 1n) }
    assert.throws(() => checkSettings(wrong), /above settingsMax/)
    await assert.rejects(deploy(URL_, wrong, contracts), /simulation failed at vault:/)
  }
  for (const name of ['settingsAdmin', 'upgradeAdmin']) {
    const wrong = { ...settings, [name]: settings.approvalsPublisher }
    assert.throws(() => checkSettings(wrong), /approvalsPublisher is also the/)
    await assert.rejects(deploy(URL_, wrong, contracts), /simulation failed at vault:/)
  }
  await assert.rejects(deploy(URL_, { ...settings, chainId: 8453 }, contracts), /for chain 8453/)
})

test('deposits can be closed and no publisher named from the start', async () => {
  const none = '0x' + '0'.repeat(40)
  // One account may have both admin roles.
  const both = { settingsAdmin: settings.upgradeAdmin }
  const closed = { ...settings, ...both, cap: '0', maxDeposit: '0', approvalsPublisher: none }
  const record = await deploy(URL_, checkSettings(closed), contracts)
  await checkRecord(URL_, closed, contracts, record)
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
  await assert.rejects(deploy(URL_, settings, swapped), /simulation failed at vaultCode/)

  for (const name of ['hash2', 'publicReturnVerifier', 'vaultCode', 'vault']) {
    const other = copy(contracts)
    const last = other[name].runtimeCode.endsWith('0') ? '1' : '0'
    other[name].runtimeCode = other[name].runtimeCode.slice(0, -1) + last
    await assert.rejects(deploy(URL_, settings, other), /Other code than the local build/)
  }
  assert.equal(await nonce(), 0)
})

test('it notices a changed answer after sending', async () => {
  const { selectors } = contracts.vaultCode
  let isSent
  const onReceipt = (change) => (method, params, answer) =>
    answer && method === 'eth_getTransactionReceipt' ? { ...answer, ...change } : answer
  for (const [change, expected] of [
    [onReceipt({ status: '0x0' }), /transaction failed/],
    [onReceipt({ contractAddress: '0x' + '12'.repeat(20) }), /Other address: hash2/],
    [(method, _, answer) => (method === 'eth_getCode' ? answer + '00' : answer), /Other code/],
    [
      (method, [call], answer) =>
        method === 'eth_call' && call.data === '0x' + selectors['cap()'] ? '0x' : answer,
      /Wrong answer: vault cap$/,
    ],
    [
      (method, [call], answer) =>
        method === 'eth_call' && call.data === '0x' + contracts.testUsdc.selectors['decimals()']
          ? '0x' + word(18)
          : answer,
      /Wrong answer: token decimals$/,
    ],
  ]) {
    isSent = false
    const proxy = await startProxy(URL_, async ({ method, params }, forward) => {
      const answer = await forward()
      isSent ||= method === 'eth_sendTransaction'
      return isSent ? change(method, params, answer) : answer
    })
    await assert.rejects(deploy(proxy.url, settings, contracts), expected).finally(proxy.stop)
    assert.equal(isSent, true)
  }
})

test('the check notices changed code, and any setting that differs', async () => {
  const record = await deploy(URL_, settings, contracts)
  const plan = {
    settings,
    at: { ...record.addresses, testUsdc: record.addresses.token },
    steps: Object.keys(contracts).map((name) => ({ name })),
  }
  await check(URL_, plan, contracts, record.deploymentBlock, true)
  const code = /Other code/
  for (const [change, expected] of [
    [{ settingsMax: '10000000001' }, code],
    [{ version: 2 }, code],
    [{ configId: '0x' + '11'.repeat(32) }, code],
    [{ cap: '10000000001' }, /vault cap/],
    [{ maxDeposit: '1' }, /vault maxDeposit/],
    [{ approvalsPublisher: settings.deployer }, /vault approvalsPublisher/],
    [{ approvalsEncryptionKey: '0x' + '22'.repeat(32) }, /vault approvalsEncryptionKey/],
    [{ settingsAdmin: settings.deployer }, /vault settingsAdmin/],
    [{ upgradeAdmin: settings.deployer }, /vault upgradeAdmin/],
  ]) {
    const other = { ...plan, settings: { ...settings, ...change } }
    await assert.rejects(check(URL_, other, contracts, record.deploymentBlock, true), expected)
    await assert.rejects(
      checkRecord(URL_, { ...settings, ...change }, contracts, record),
      /The record has another/
    )
  }
  await assert.rejects(
    check(URL_, plan, contracts, record.deploymentBlock + 1, true),
    /vault deploymentBlock/
  )
  const later = { ...record, release: 2 }
  await assert.rejects(checkRecord(URL_, settings, contracts, later), /another release/)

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

  for (const name of ['vaultCode', 'vault']) {
    const address = record.addresses[name]
    const found = await rpc(URL_, 'eth_getCode', address, 'latest')
    const last = found.endsWith('00') ? '01' : '00'
    await rpc(URL_, 'anvil_setCode', address, found.slice(0, -2) + last)
    const expected = name === 'vault' ? /local build: vault$/ : /local build: release 1$/
    await assert.rejects(checkRecord(URL_, settings, contracts, record), expected)
    await rpc(URL_, 'anvil_setCode', address, found)
  }
  await checkRecord(URL_, settings, contracts, record)
})

test('the check compares every code hash in the record', async () => {
  const record = await deploy(URL_, settings, contracts)
  const names = Object.keys(record.addresses)
  assert.deepEqual(names, [
    'hash2',
    'hash3',
    'depositVerifier',
    'withdrawalVerifier',
    'publicReturnVerifier',
    'vaultCode',
    'vault',
    'token',
  ])
  const refused = (codeHashes, name) =>
    assert.rejects(
      checkRecord(URL_, settings, contracts, { ...record, codeHashes }),
      new RegExp('The record has another code hash: ' + name + '$')
    )
  for (const name of names) {
    const right = record.codeHashes[name]
    const last = right.endsWith('0') ? '1' : '0'
    await refused({ ...record.codeHashes, [name]: right.slice(0, -1) + last }, name)
    const { [name]: _, ...rest } = record.codeHashes
    await refused(rest, name)
  }
  await refused(undefined, names[0])
  await refused({}, names[0])
  await refused({ ...record.codeHashes, another: record.codeHashes.vault }, 'another')
  await checkRecord(URL_, settings, contracts, record)

  // The code of an existing token isn't in the build, so only the record can show that it has changed.
  const existing = { ...settings, token: record.addresses.token }
  const second = await deploy(URL_, existing, contracts)
  await checkRecord(URL_, existing, contracts, second)
  const code = await rpc(URL_, 'eth_getCode', existing.token, 'latest')
  await rpc(URL_, 'anvil_setCode', existing.token, code + '00')
  await assert.rejects(checkRecord(URL_, existing, contracts, second), /another code hash: token$/)
})

test('the check names what an admin has changed since the deployment', async () => {
  const record = await deploy(URL_, settings, contracts)
  const { vault, vaultCode } = record.addresses
  const { selectors } = contracts.vaultCode
  const call = async (from, signature, ...values) => {
    await rpc(URL_, 'anvil_setBalance', from, '0xde0b6b3a7640000')
    const data = '0x' + selectors[signature] + values.map(word).join('')
    await send(URL_, { from, to: vault, data, gas: '0x7a120' })
  }
  const refused = (expected) =>
    assert.rejects(checkRecord(URL_, settings, contracts, record), expected)
  await call(settings.settingsAdmin, 'setCap(uint256)', 5)
  await refused(/vault cap/)
  await call(settings.settingsAdmin, 'setCap(uint256)', BigInt(settings.cap))
  await call(settings.settingsAdmin, 'nameSettingsAdmin(address)', settings.deployer)
  await refused(/vault pendingSettingsAdmin/)
  await call(settings.settingsAdmin, 'nameSettingsAdmin(address)', '0x' + '0'.repeat(40))
  await call(settings.upgradeAdmin, 'nameUpgradeAdmin(address)', settings.deployer)
  await refused(/vault pendingUpgradeAdmin/)
  await call(settings.upgradeAdmin, 'nameUpgradeAdmin(address)', '0x' + '0'.repeat(40))
  await checkRecord(URL_, settings, contracts, record)

  // Another copy of the same code gives the same answers. Only the place where the proxy keeps the address
  // of its code can show the difference before anyone asks.
  const slot = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
  assert.equal(await rpc(URL_, 'eth_getStorageAt', vault, slot, 'latest'), '0x' + word(vaultCode))
  await rpc(URL_, 'anvil_setStorageAt', vault, slot, '0x' + word(settings.deployer))
  await refused(/runs other code/)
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
  assert.deepEqual(Object.keys(contracts), [...names, 'testUsdc', 'vaultCode', 'vault'])
  assert.equal(/pragma solidity/.test(readFileSync(join(folder, 'contracts.json'), 'utf8')), false)
  // It never replaces a folder.
  const again = () =>
    execFileSync(
      'node',
      [
        ...[join(root, 'scripts/export-bundle.mjs'), folder],
        ...['--build', join(work, 'build'), '--allow-changes'],
      ],
      { stdio: 'pipe' }
    )
  assert.throws(again, /EEXIST/)
})

test('no variable changes the code of a bundle, and other compiler settings are refused', () => {
  const run = (from, target, variables) =>
    execFileSync(
      'node',
      [
        ...[join(from, 'scripts/export-bundle.mjs'), target],
        ...['--build', join(work, 'build-' + basename(target)), '--allow-changes'],
      ],
      { env: { ...process.env, ...variables }, stdio: 'pipe' }
    )
  const same = join(work, 'with-variables')
  run(root, same, { FOUNDRY_OPTIMIZER_RUNS: '1', DAPP_OPTIMIZER_RUNS: '1' })
  const contractsOf = (path) => readFileSync(join(path, 'contracts.json'), 'utf8')
  assert.equal(contractsOf(same), contractsOf(folder))

  // Forge also reads a `.env` next to foundry.toml. This is a copy of the package with one.
  const other = join(work, 'package')
  mkdirSync(other)
  for (const name of ['abi', 'foundry.toml', 'generated', 'local', 'scripts', 'src', 'test']) {
    cpSync(join(root, name), join(other, name), { recursive: true })
  }
  symlinkSync(join(root, 'node_modules'), join(other, 'node_modules'))
  writeFileSync(join(other, '.env'), 'FOUNDRY_OPTIMIZER_RUNS=1\n')
  const target = join(work, 'with-env-file')
  assert.throws(
    () => run(other, target),
    /Refused: \w+ was compiled with other settings.*"runs":1}/
  )
  assert.equal(existsSync(target), false)
})

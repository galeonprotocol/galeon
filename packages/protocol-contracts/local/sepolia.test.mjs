// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-076
//
// The route for Base Sepolia on a local chain that looks like it: what it does, and what it refuses before
// anything is sent. `resume.test.mjs` has what happens after that. Run it with `pnpm local:test`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { createdAddress, hex, keccak, rpc, same, send, word } from './chain.mjs'
import { deploy } from './deploy.mjs'
import { FEE_ORACLE, finality, openBaseSepolia } from './network.mjs'
import { readRecord, recordPath } from './record.mjs'
import { makeKeystore } from './rehearse.mjs'
import { usdc } from './screen.mjs'
import { checkBaseSepolia } from './sepolia.mjs'
import { castSigner } from './signer.mjs'
import { answerWith, FAST, startAnvil, startCopy, startProxy } from './test-copy.mjs'

const OTHER = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB'
let copy

before(async () => {
  copy = await startCopy()
})
after(() => copy?.stop())

const pathOf = ({ options }) => recordPath(options.folder, true, 1)

/** It refuses, sent nothing, and left no record. */
async function refusesFirst(deployment, changes, expected) {
  const count = await copy.count(deployment.deployer)
  await assert.rejects(deployment.run(changes), expected)
  assert.equal(await copy.count(deployment.deployer), count)
  assert.equal(existsSync(pathOf(deployment)), false)
}

test('without send it shows the whole decision on one screen, and sends nothing', async () => {
  const deployment = await copy.newDeployment()
  const { options, text, run, deployer, safe } = deployment
  const { settings, bundle } = options
  const nobody = () => assert.fail('nothing to type or sign')
  const see = async (changes) => {
    text.length = 0
    assert.equal(await run({ send: false, confirm: nobody, sign: nobody, ...changes }), undefined)
    return text.slice(text.indexOf(''))
  }
  const shown = await see()
  assert.ok(shown.length <= 24)
  const planned = createdAddress(deployer, 6)
  assert.deepEqual(shown.slice(-2), [
    'Planned vault: ' + planned,
    'Simulated and checked. Nothing was sent. Add --send to deploy',
  ])
  for (const expected of [
    /^A copy of Base Sepolia on this machine, chain 84532$/m,
    new RegExp(`^  Deployer +${deployer}, with 1 ETH$`, 'm'),
    /^  It can spend at most +0\.\d+ ETH, at up to \d+ wei per gas$/m,
    new RegExp(`^  Settings admin +${deployer}, the deployer$`, 'm'),
    new RegExp(`^  Upgrade admin +${deployer}, the deployer$`, 'm'),
    /^This one key can change the vault's code and take all the test money in it. It can also change every setting.$/m,
    new RegExp(`^  Approvals publisher +${settings.approvalsPublisher}$`, 'm'),
    new RegExp(`^  Encryption key +${settings.approvalsEncryptionKey}$`, 'm'),
    new RegExp(`^  Token +${settings.token}$`, 'm'),
    /^  Cap +10,000 USDC$/m,
    /^  Largest deposit +1,000 USDC$/m,
    /^  Settings maximum +10,000 USDC, which nobody can change later$/m,
    new RegExp(`^  Built from commit +${bundle.commit}$`, 'm'),
  ]) {
    assert.match(shown.join('\n'), expected)
  }
  const other = await see({ settings: { ...settings, upgradeAdmin: safe } })
  assert.ok(other.includes(`  Upgrade admin        ${safe}`))
  assert.match(other.join('\n'), /^The upgrade admin can change the vault's code and take all/m)
  const half = await see({ settings: { ...settings, settingsAdmin: safe } })
  assert.match(half.join('\n'), /^This one key can change the vault's code and take.* in it\.$/m)

  assert.deepEqual(['0', '1', '1234567890', '1000500000'].map(usdc), [
    ...['0 USDC', '0.000001 USDC', '1,234.56789 USDC', '1,000.5 USDC'],
  ])
  assert.equal(await copy.count(deployer), 0)
  assert.equal(existsSync(pathOf(deployment)), false)
})

test('it sends only after the operator types the planned address', async () => {
  const deployment = await copy.newDeployment()
  const planned = createdAddress(deployment.deployer, 6)
  for (const typed of ['', 'yes', planned.toLowerCase(), planned.slice(0, -1), OTHER]) {
    await refusesFirst(
      deployment,
      { confirm: async () => typed },
      /isn't the address of the planned/
    )
  }
  // Something else was sent while the operator was reading.
  const late = async () => {
    await rpc(copy.url, 'anvil_setNonce', deployment.deployer, '0x1')
    return planned
  }
  await assert.rejects(deployment.run({ confirm: late }), /sent something in the meantime/)
  assert.equal(existsSync(pathOf(deployment)), false)
})

test('it deploys with fixed fields, and its record names everything', async () => {
  const deployment = await copy.newDeployment()
  const { options, run, deployer } = deployment
  const { settings, bundle } = options
  let price
  const sign = (transaction) => {
    // The record is on the disk before anything is signed, with every earlier hash.
    const { status, attempts } = readRecord(pathOf(deployment))
    assert.equal(status, 'unfinished')
    assert.equal(Object.keys(attempts).length, transaction.nonce)
    price = [transaction.highest, transaction.tip]
    return options.sign(transaction)
  }
  const record = await run({ sign })
  assert.deepEqual(record, readRecord(pathOf(deployment)))
  assert.equal(record.status, 'finished')
  assert.equal(record.network, 'copy-of-base-sepolia')
  assert.equal(record.commit, bundle.commit)
  assert.equal(record.tokenIsTest, false)
  for (const [name, value] of Object.entries(settings)) {
    assert.equal(name === 'token' ? record.addresses.token : record[name], value, name)
  }
  const names = Object.keys(record.transactions)
  assert.equal(names.length, 7)
  for (const [nonce, name] of names.entries()) {
    const hash = record.transactions[name]
    const sent = await rpc(copy.url, 'eth_getTransactionByHash', hash)
    assert.equal(record.addresses[name], createdAddress(deployer, nonce))
    assert.equal(Number(sent.nonce), nonce)
    assert.equal(Number(sent.chainId), 84532)
    assert.equal(Number(sent.gas), { hash2: 5e6, hash3: 5e6, vaultCode: 7e6 }[name] ?? 3e6)
    assert.deepEqual([sent.maxFeePerGas, sent.maxPriorityFeePerGas].map(BigInt), price)
    const code = await rpc(copy.url, 'eth_getCode', record.addresses[name], 'latest')
    assert.equal(record.codeHashes[name], keccak(code))
  }
  await assert.rejects(run(), /version 1 is already deployed/)
  // Without the record, the chain still shows the vault.
  const lost = { folder: options.folder + '-lost' }
  await assert.rejects(run(lost), /already made a vault of this version: 0x/)
  assert.equal(await copy.count(deployer), 7)
})

test('without the record, a machine that is behind does not hide the vault', async () => {
  const { options, run, deployer } = await copy.newDeployment()
  const { addresses } = await run()
  // Its last block is the one before the vault, and it doesn't know the number of the next one.
  const behind = ({ method, params }, forward) => {
    const isVault = method === 'eth_getCode' && same(params[0], addresses.vault)
    return isVault && params[1] === 'latest' ? '0x' : forward()
  }
  const proxy = await startProxy(copy.url, behind)
  const lost = { node: await proxy.open(), folder: options.folder + '-lost' }
  await assert.rejects(run(lost), /already made a vault of this version: 0x/).finally(proxy.stop)
  assert.equal(await copy.count(deployer), 7)
})

test('the check compares the record, and says whether the deployment is final', async () => {
  const deployment = await copy.newDeployment()
  const { options, text, run } = deployment
  const record = await run()
  const check = (change = {}, more = {}) =>
    checkBaseSepolia({ ...options, record: { ...record, ...change }, ...more })
  assert.equal((await check()).isFinal, false)
  assert.match(text.at(-1), /Not final yet: \d+ blocks to go/)

  const wrong = '0x' + '12'.repeat(32)
  const { transactions, codeHashes, deploymentBlock } = record
  for (const [change, expected] of [
    [{ status: 'unfinished' }, /not finished. Continue it with --send/],
    [{ network: 'base-sepolia' }, /for another network/],
    [{ deploymentBlockHash: wrong }, /block of the deployment was replaced/],
    [{ codeHashes: { ...codeHashes, vault: wrong } }, /another code hash: vault/],
    [{ transactions: { ...transactions, vault: wrong } }, /another transaction: vault/],
    [
      { transactions: { ...transactions, hash2: transactions.hash3 } },
      /another transaction: hash2/,
    ],
    [{ transactions: {} }, /another transaction: hash2/],
    [{ cap: '5' }, /record has another cap/],
  ]) {
    await assert.rejects(check(change), expected)
  }
  // The record and the settings agree on a deployer that sent nothing.
  const settings = { ...options.settings, deployer: OTHER }
  const another = /Another account than the deployer in the record created hash2/
  await assert.rejects(check({ deployer: OTHER }, { settings }), another)

  // It names the commit of the build that it compared, and a record that names another one.
  text.length = 0
  await check()
  assert.equal(text[0], 'Compared with the build of commit ' + options.bundle.commit)
  assert.equal(text.join('\n').includes('another commit'), false)
  const commit = 'c1'.repeat(20)
  await check({ commit })
  assert.ok(text.includes('The record names another commit: ' + commit))

  const { hash } = await rpc(copy.url, 'eth_getBlockByNumber', '0x1', false)
  const earlier = { deploymentBlock: 1, deploymentBlockHash: hash }
  await assert.rejects(check(earlier), /vault deploymentBlock/)
  await assert.rejects(check({}, { now: { cap: '5' } }), /Wrong answer: vault cap$/)

  await rpc(copy.url, 'anvil_mine', '0x80')
  assert.equal((await check()).isFinal, true)
  assert.match(text.at(-1), /is final/)
  assert.equal(record.deploymentBlock, deploymentBlock)
})

test('the check refuses a node whose latest block is older than its final one', async () => {
  const { options, run, deployer } = await copy.newDeployment()
  const record = await run()
  const { selectors } = copy.bundle.contracts.vaultCode
  const data = '0x' + selectors['setCap(uint256)'] + word(5)
  await rpc(copy.url, 'anvil_impersonateAccount', deployer)
  await send(copy.url, { from: deployer, to: record.addresses.vault, data, gas: '0x7a120' })
  await rpc(copy.url, 'anvil_mine', '0x80')
  await assert.rejects(checkBaseSepolia({ ...options, record }), /Wrong answer: vault cap$/)

  // Its latest block has the vault, and not the new cap.
  const behind = await startProxy(copy.url, ({ method }, forward) =>
    method === 'eth_blockNumber' ? hex(record.deploymentBlock) : forward()
  )
  const check = checkBaseSepolia({ ...options, node: await behind.open(), record })
  const expected = /The node is behind: its latest block is \d+, and block \d+ is final already/
  await assert.rejects(check, expected).finally(behind.stop)
})

test('the check refuses a node that gives no final block, and a new local chain has one', async () => {
  const { options, run } = await copy.newDeployment()
  const record = await run()
  for (const answer of [null, {}]) {
    const silent = await startProxy(copy.url, ({ params }, forward) =>
      params[0] === 'finalized' ? answer : forward()
    )
    const check = checkBaseSepolia({ ...options, node: await silent.open(), record })
    await assert.rejects(check, /Refused: the node gives no final block/).finally(silent.stop)
  }
  const fresh = await startAnvil('--network', 'base')
  try {
    const { hash } = await rpc(fresh.url, 'eth_getBlockByNumber', '0x0', false)
    const first = { deploymentBlock: 0, deploymentBlockHash: hash }
    assert.deepEqual(await finality(fresh.url, first), { isFinal: true, missing: 0, latest: 0 })
  } finally {
    fresh.stop()
  }
})

test('during the handover the check names each role that waits for the new admin', async () => {
  const { options, run, deployer, safe } = await copy.newDeployment()
  const record = await run()
  const { selectors } = copy.bundle.contracts.vaultCode
  await rpc(copy.url, 'anvil_impersonateAccount', deployer)
  const now = { settingsAdmin: safe, upgradeAdmin: safe }
  const names = async () => {
    const { message } = await checkBaseSepolia({ ...options, record, now }).catch((error) => error)
    return message.match(/pending\w+/g)
  }
  assert.equal(await names(), null)
  const seen = []
  for (const role of ['SettingsAdmin', 'UpgradeAdmin']) {
    const data = '0x' + selectors[`name${role}(address)`] + word(safe)
    await send(copy.url, { from: deployer, to: record.addresses.vault, data, gas: '0x7a120' })
    seen.push('pending' + role)
    assert.deepEqual(await names(), seen)
  }
})

test('another chain refuses what cast send signs with --chain 84532', async () => {
  const folder = join(copy.work, 'other-chain')
  mkdirSync(folder)
  const { deployer, options } = makeKeystore(folder)
  const other = await startAnvil()
  try {
    await rpc(other.url, 'anvil_setBalance', deployer, '0xde0b6b3a7640000')
    const args = ['send', OTHER, 'setCap(uint256)', '5', '--chain', '84532', ...options]
    const run = () => spawnSync('cast', [...args, '--rpc-url', other.url], { encoding: 'utf8' })
    const count = async () =>
      Number(await rpc(other.url, 'eth_getTransactionCount', deployer, 'latest'))
    await rpc(other.url, 'anvil_setChainId', 84533)
    const { status, stderr } = run()
    assert.notEqual(status, 0)
    assert.match(stderr, /invalid chain id/)
    assert.equal(await count(), 0)
    await rpc(other.url, 'anvil_setChainId', 84532)
    assert.equal(run().status, 0)
    assert.equal(await count(), 1)
  } finally {
    other.stop()
  }
})

test('it refuses an unready chain or deployer before anything is sent', async () => {
  const deployment = await copy.newDeployment({ hasSafe: true })
  const { deployer, safe, options } = deployment
  const set = (method, ...values) => rpc(copy.url, method, ...values)
  const refuses = (expected, changes) => refusesFirst(deployment, changes, expected)

  await refuses(/names no commit/, { bundle: { ...options.bundle, commit: null } })
  for (const code of ['0x', '0xef0100' + '12'.repeat(20)]) {
    await set('anvil_setCode', safe, code)
    await refuses(
      /settingsAdmin has no contract on this chain. It should be the deployer or a Safe/
    )
  }
  await set('anvil_setCode', safe, '0x00')
  const plain = { ...options.settings, upgradeAdmin: OTHER }
  await refuses(/upgradeAdmin has no contract/, { settings: plain })
  await set('anvil_setCode', deployer, '0xef0100' + '12'.repeat(20))
  await refuses(/the deployer has code, which could act in its name/)
  await set('anvil_setCode', deployer, '0x')

  for (const balance of ['0x0', '0x2386f26fc10000']) {
    await set('anvil_setBalance', deployer, balance) // nothing, and 0.01 ETH
    await refuses(
      /does not have enough ETH for all of it. It has 0(\.01)? ETH, and needs 0\.\d+ ETH/
    )
  }
  await set('anvil_setBalance', deployer, '0xde0b6b3a7640000')

  await set('anvil_setNonce', deployer, '0x65')
  await refuses(/has sent 101 transactions. Use a new account/)
  await set('anvil_setNonce', deployer, '0x0')

  const oracle = await rpc(copy.url, 'eth_getCode', FEE_ORACLE, 'latest')
  await set('anvil_setCode', FEE_ORACLE, '0x')
  await refuses(/no contract for the fees of Base/)
  // A fee for the data of 0.1 ETH each is more than the account has, whatever the gas costs.
  await set('anvil_setCode', FEE_ORACLE, answerWith(10n ** 17n))
  await refuses(/does not have enough ETH for all of it. It has 1 ETH, and needs 1\.\d+ ETH/)
  await set('anvil_setCode', FEE_ORACLE, oracle)

  const change = async ({ method, params }, forward) => {
    if (method === 'eth_maxPriorityFeePerGas') return '0x12a05f200' // 5 gwei
    if (method === 'eth_getTransactionCount' && params[1] === 'pending' && isPending) return '0x1'
    return forward()
  }
  let isPending = false
  const proxy = await startProxy(copy.url, change)
  try {
    const node = await proxy.open()
    await refuses(/gas costs far more than usual/, { node })
    isPending = true
    await refuses(/has a pending transaction/, { node })
  } finally {
    proxy.stop()
  }
})

test('a chain without the BLS12-381 operations is refused', async () => {
  const old = await startAnvil('--network', 'base', '--hardfork', 'holocene')
  try {
    const { contracts } = copy.bundle
    const text = readFileSync(join(copy.bundleFolder, 'settings.plain.json'), 'utf8')
    const expected =
      /Wrong answer: depositVerifier with its real proof, withdrawalVerifier with its real proof, publicReturnVerifier with its real proof$/
    await assert.rejects(deploy(old.url, JSON.parse(text), contracts), expected)
  } finally {
    old.stop()
  }
})

test('verifiers that refuse a real proof, or accept a changed one, are refused', async () => {
  const deployment = await copy.newDeployment()
  const { options, run } = deployment
  const names = ['depositVerifier', 'withdrawalVerifier', 'publicReturnVerifier']
  let verifiers = []
  // Every verifier gives the same answer to both questions, in the simulation and to a call.
  const always = (word) => async (call, forward) => {
    const answer = await forward()
    if (call.method === 'eth_call') {
      return verifiers.includes(call.params[0].to?.toLowerCase()) ? word : answer
    }
    if (call.method !== 'eth_simulateV1') return answer
    const calls = answer[0].calls.map((one, i, all) =>
      i < all.length - 6 ? one : { ...one, returnData: word }
    )
    return [{ ...answer[0], calls }]
  }
  const cases = [
    ['0', 'with its real proof'],
    ['1', 'with a changed signal'],
  ].map(([digit, question]) => {
    const wrong = names.map((name) => `${name} ${question}`).join(', ')
    return [always('0x' + digit.padStart(64, '0')), new RegExp(`Wrong answer: ${wrong}$`)]
  })
  const withNode = async (change, use) => {
    const proxy = await startProxy(copy.url, change)
    await use(await proxy.open()).finally(proxy.stop)
  }
  for (const [change, expected] of cases) {
    await withNode(change, (node) => refusesFirst(deployment, { node }, expected))
  }
  const record = await run()
  verifiers = names.map((name) => record.addresses[name].toLowerCase())
  for (const [change, expected] of cases) {
    await withNode(change, (node) =>
      assert.rejects(checkBaseSepolia({ ...options, node, record }), expected)
    )
  }
})

test('it refuses a keystore of another account, and one that does not open', async () => {
  const deployment = await copy.newDeployment()
  const other = await copy.newDeployment()
  const expected = new RegExp(`keystore is of ${other.deployer}`, 'i')
  await assert.rejects(deployment.run({ sign: other.options.sign }), expected)
  const missing = castSigner(['--keystore', join(copy.work, 'no-such-keystore')])
  await assert.rejects(deployment.run({ sign: missing }), /cast did not sign. Nothing was sent/)
  assert.equal(await copy.count(deployment.deployer), 0)
  assert.deepEqual(readRecord(pathOf(deployment)).attempts, {})
})

test('the commands only take the settings file of their bundle', () => {
  const { BASE_SEPOLIA_RPC_URL: _, ...env } = process.env
  const right = join(copy.bundleFolder, 'settings.base-sepolia.json')
  const changed = join(copy.work, 'changed.json')
  const file = JSON.parse(readFileSync(right, 'utf8'))
  writeFileSync(changed, JSON.stringify({ ...file, version: 2 }, null, 2) + '\n')
  for (const [command, ...more] of [['deploy.mjs'], ['upgrade.mjs', '--release', '2']]) {
    const run = (settings) => {
      const args = ['--network', 'base-sepolia', '--settings', settings, ...more]
      return spawnSync('node', [join(copy.bundleFolder, command), ...args], {
        ...{ env, encoding: 'utf8' },
      }).stderr
    }
    assert.match(run(changed), /settings file is not the one of the commit in contracts.json/)
    assert.match(run(right), /^Set BASE_SEPOLIA_RPC_URL/) // the next thing that is missing
  }
})

test('a copy behind https is refused as Base Sepolia', async () => {
  const { fetch } = globalThis
  let version
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://example.com')
    if (version && JSON.parse(options.body).method === 'web3_clientVersion') {
      return Response.json({ jsonrpc: '2.0', id: 1, result: version })
    }
    return fetch(copy.url, options)
  }
  try {
    const open = () => openBaseSepolia('https://example.com', false, FAST)
    await assert.rejects(open(), /this node is anvil, so it has a copy/)
    version = 'reth/v2.8.1'
    assert.equal(Number(await rpc(await open(), 'eth_chainId')), 84532)
  } finally {
    globalThis.fetch = fetch
  }
})

test('only https, or anvil on 127.0.0.1 with --copy, and never another chain', async () => {
  const open = (url, isCopy) => openBaseSepolia(url, isCopy, FAST)
  for (const url of [undefined, '', 'sepolia.base.org', '/v2/made-up-key']) {
    await assert.rejects(
      open(url, false),
      /^Error: Set BASE_SEPOLIA_RPC_URL to .*sepolia\.base\.org$/
    )
  }
  await assert.rejects(open('http://sepolia.base.org', false), /must start with https/)
  await assert.rejects(open(copy.url, false), /must start with https:.*add --copy/)
  await assert.rejects(open('https://me:secret@example.com', false), {
    message: /^Refused: BASE_SEPOLIA_RPC_URL has a user or password. Use an address without them$/,
  })
  for (const url of ['https://sepolia.base.org', 'http://localhost:8545', 'https://127.0.0.1']) {
    await assert.rejects(open(url, true), /only for anvil on http:\/\/127.0.0.1/)
  }
  for (const [method, answer, expected] of [
    ['web3_clientVersion', 'reth/v2.8.1', /reth\/v2.8.1 is not anvil/],
    ['eth_chainId', '0x2105', /the node is on chain 8453/],
  ]) {
    const proxy = await startProxy(copy.url, (call, forward) =>
      call.method === method ? answer : forward()
    )
    await assert.rejects(proxy.open(), expected).finally(proxy.stop)
  }
})

// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-075
//
// What happens when a deployment stops, when the node is slow or behind, and when it gives a changed answer
// after sending. Everything on a local chain. Run it with `pnpm local:test`.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { createdAddress, rpc, same } from './chain.mjs'
import { readBundle } from './deploy.mjs'
import { isFinished, readRecord, recordPath } from './record.mjs'
import { drop, startCopy, startProxy } from './test-copy.mjs'

const NAMES = [
  ...['hash2', 'hash3', 'depositVerifier', 'withdrawalVerifier', 'publicReturnVerifier'],
  ...['vaultCode', 'vault'],
]
let copy

before(async () => {
  copy = await startCopy()
})
after(() => copy?.stop())

const recordOf = ({ options }) => readRecord(recordPath(options.folder, true, 1))

/** Runs with a changed node, and stops it afterwards. */
async function withProxy(change, use) {
  const proxy = await startProxy(copy.url, change)
  try {
    return await use(await proxy.open())
  } finally {
    proxy.stop()
  }
}

test('it continues after a stop at each transaction, and makes one vault', async () => {
  const deployment = await copy.newDeployment()
  const { options, deployer, run } = deployment
  for (const [i, name] of NAMES.entries()) {
    // Before it is signed. The record exists, and has the hashes of the earlier ones.
    const stop = async (transaction) => {
      if (transaction.name !== name) return options.sign(transaction)
      const record = recordOf(deployment)
      assert.equal(record.status, 'unfinished')
      assert.deepEqual(Object.keys(record.attempts), NAMES.slice(0, i))
      throw new Error('stopped')
    }
    await assert.rejects(run({ sign: stop }), /stopped/, name)
    assert.equal(await copy.count(deployer), i)

    // After its hash is written down, and before the node gets it.
    const lost = ({ method }, forward) => {
      if (method === 'eth_sendRawTransaction') throw drop()
      return forward()
    }
    await withProxy(lost, (node) => assert.rejects(run({ node }), /may not have been sent/))
    assert.equal(await copy.count(deployer), i)
    assert.equal(recordOf(deployment).attempts[name].length, 1)

    // After it is in a block, and before anyone sees the receipt.
    let isSent = false
    const silent = async ({ method }, forward) => {
      if (isSent) throw drop()
      isSent = method === 'eth_sendRawTransaction'
      return forward()
    }
    await withProxy(silent, (node) => assert.rejects(run({ node }), /failed 3 times/))
    assert.equal(await copy.count(deployer), i + 1)
    assert.equal(isFinished(recordOf(deployment)), false)
  }
  // Only the checks are left, so nobody has to type or sign anything.
  const nobody = () => assert.fail('nothing to sign or type')
  const record = await run({ sign: nobody, confirm: nobody })
  assert.equal(isFinished(record), true)
  assert.equal(await copy.count(deployer), NAMES.length)
  assert.deepEqual(Object.keys(record.transactions), NAMES)
  await assert.rejects(run(), /version 1 is already deployed/)
  assert.equal(await copy.count(deployer), NAMES.length)
})

test('a stop before the vault leaves no vault, and other settings or code cannot continue', async () => {
  const deployment = await copy.newDeployment()
  const { options, run, deployer } = deployment
  const stop = async (transaction) => {
    if (transaction.name === 'vault') throw new Error('stopped')
    return options.sign(transaction)
  }
  await assert.rejects(run({ sign: stop }), /stopped/)
  const { settings, bundle } = options
  for (const [name, value] of [
    ['cap', '5'],
    ['approvalsPublisher', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB'],
  ]) {
    const other = { ...settings, [name]: value }
    await assert.rejects(run({ settings: other }), new RegExp('started with another ' + name))
  }
  const later = { ...bundle, commit: 'c1'.repeat(20) }
  await assert.rejects(run({ bundle: later }), /started with another commit/)

  // Another contracts.json that names the same commit, and is right in itself.
  const folder = join(copy.work, 'other-bundle')
  mkdirSync(folder)
  const file = JSON.parse(readFileSync(join(copy.bundleFolder, 'contracts.json'), 'utf8'))
  const { vaultCode, vault } = file.contracts
  const swapped = { ...file, contracts: { ...file.contracts, vaultCode: vault, vault: vaultCode } }
  writeFileSync(join(folder, 'contracts.json'), JSON.stringify(swapped))
  const other = { ...bundle, sha256: readBundle(folder).sha256 }
  await assert.rejects(run({ bundle: other }), /started with another bundleSha256/)

  // Another transaction with the nonce of the vault ends it for good.
  await rpc(copy.url, 'anvil_setNonce', deployer, '0x7')
  await assert.rejects(run(), /can't continue: the deployer used nonce 6, meant for vault/)
})

test('it compares the helpers before it sends the vault', async () => {
  for (const name of ['hash3', 'publicReturnVerifier', 'vaultCode']) {
    const deployment = await copy.newDeployment()
    const { deployer, run } = deployment
    let address
    const changed = async ({ method, params }, forward) => {
      const answer = await forward()
      address ??= recordOf(deployment)?.addresses[name]
      return method === 'eth_getCode' && same(params[0], address) ? answer + '00' : answer
    }
    const expected = new RegExp('Other code than the local build: ' + name)
    await withProxy(changed, (node) => assert.rejects(run({ node }), expected))
    assert.equal(await copy.count(deployer), 6)
    assert.equal(recordOf(deployment).attempts.vault, undefined)
  }
})

test('it refuses a changed answer from the node after sending', async () => {
  const receipt = (change) => async (call, forward) => {
    const answer = await forward()
    return answer && call.method === 'eth_getTransactionReceipt' ? { ...answer, ...change } : answer
  }
  const other = '0x' + '12'.repeat(20)
  for (const [change, expected] of [
    [receipt({ status: '0x0' }), /transaction of hash2 failed/],
    [receipt({ contractAddress: other }), /created another address for hash2/],
    [receipt({ transactionHash: '0x' + '12'.repeat(32) }), /receipt of another transaction/],
    // The block of the receipt is never the one that the node gives for its number.
    [receipt({ blockHash: '0x' + '12'.repeat(32) }), /No receipt yet for hash2/],
    [
      async ({ method }, forward) =>
        method === 'eth_sendRawTransaction' ? '0x' + '12'.repeat(32) : forward(),
      /answered with another hash/,
    ],
  ]) {
    const deployment = await copy.newDeployment()
    await withProxy(change, (node) => assert.rejects(deployment.run({ node }), expected))
    assert.ok((await copy.count(deployment.deployer)) <= 1)
    assert.equal(isFinished(await deployment.run()), true)
  }
})

test('the record stays unfinished until the last checks pass', async () => {
  const deployment = await copy.newDeployment()
  let isVaultThere = false
  const wrong = async ({ method, params }, forward) => {
    const answer = await forward()
    if (method === 'eth_getTransactionReceipt' && answer) {
      isVaultThere = same(answer.contractAddress, recordOf(deployment).addresses.vault)
    }
    const isCap = params[0]?.data === '0x' + copy.bundle.contracts.vaultCode.selectors['cap()']
    return isVaultThere && method === 'eth_call' && isCap ? '0x' + '0'.repeat(64) : answer
  }
  const expected = /The vault exists at 0x\w{40}, but a check failed.*Wrong answer: vault cap/
  await withProxy(wrong, (node) => assert.rejects(deployment.run({ node }), expected))
  assert.equal(recordOf(deployment).status, 'unfinished')
  assert.equal(isFinished(await deployment.run()), true)
  assert.equal(await copy.count(deployment.deployer), NAMES.length)
})

test('a node that is slow, busy or behind does not look like a failed deployment', async () => {
  const { run, deployer } = await copy.newDeployment()
  const vault = createdAddress(deployer, 6).toLowerCase()
  const cap = '0x' + copy.bundle.contracts.vaultCode.selectors['cap()']
  const asked = {}
  const slow = async ({ method, params }, forward) => {
    const key = method + JSON.stringify(params)
    asked[key] = (asked[key] ?? 0) + 1
    if (method === 'eth_getTransactionReceipt' && asked[key] < 4) return null
    // Only for the vault's own address and one of its reads: every repeated question takes a pause.
    const isFirst = asked[key] === 1 && JSON.stringify(params).toLowerCase().includes(vault)
    if (method === 'eth_getCode' && isFirst) throw new Error('block not found')
    if (method === 'eth_call' && isFirst && params[0].data === cap) throw new Error('rate limit')
    if (method === 'eth_sendRawTransaction') {
      // The first answer is lost, and the second one says that the node has it already.
      const answer = await forward()
      if (asked[key] === 1) throw drop()
      return answer
    }
    return forward()
  }
  const record = await withProxy(slow, (node) => run({ node }))
  assert.equal(isFinished(record), true)
  const repeated = Object.keys(asked).filter(
    (key) => /getCode|eth_call/.test(key) && asked[key] > 1
  )
  assert.ok(repeated.length >= 2)
  assert.equal(await copy.count(deployer), NAMES.length)
})

test('it waits for its own pending transaction, and refuses one that it does not know', async () => {
  const { run, deployer, options } = await copy.newDeployment()
  await rpc(copy.url, 'evm_setAutomine', false)
  try {
    await assert.rejects(run(), /No receipt yet for hash2: 0x\w{64}. Run the same command again/)
    assert.equal(await copy.count(deployer), 0)
    // The same transaction isn't sent again, and only counts once it is in a block.
    const nobody = () => assert.fail('nothing to sign')
    await assert.rejects(run({ sign: nobody }), /No receipt yet for hash2/)
    const unknown = run({ folder: options.folder + '-other' })
    await assert.rejects(unknown, /deployer has a pending transaction/)
  } finally {
    await rpc(copy.url, 'evm_setAutomine', true)
  }
  await rpc(copy.url, 'evm_mine')
  assert.equal(isFinished(await run()), true)
  assert.equal(await copy.count(deployer), NAMES.length)
})

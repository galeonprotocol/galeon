// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-078
//
// The rehearsal of the whole route, and what the upgrade command refuses. Everything on a local chain that
// looks like Base Sepolia. Run it with `pnpm local:test`.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { createdAddress, rpc, same, send, word } from './chain.mjs'
import { vaultCode } from './deploy.mjs'
import { readRecord, recordPath } from './record.mjs'
import { rehearse } from './rehearse.mjs'
import { changedSettings, checkBaseSepolia } from './sepolia.mjs'
import { answerWith, drop, startCopy, startProxy, TIMES } from './test-copy.mjs'
import { prepareUpgrade, upgradeCall } from './upgrade.mjs'

/** Where a proxy keeps the address of its code, from ERC-1967. */
const SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'

let copy
before(async () => {
  copy = await startCopy()
})
after(() => copy?.stop())

test('the whole rehearsal: deploy, change a setting, upgrade twice, hand over, check', async () => {
  const text = []
  const folder = copy.bundleFolder
  const url = copy.url
  // A `cast` that writes down what it is asked, and then runs the real one.
  const { PATH } = process.env
  const real = execFileSync('which', ['cast'], { encoding: 'utf8' }).trim()
  const tools = join(copy.work, 'tools')
  const seen = join(copy.work, 'asked')
  mkdirSync(tools)
  const script = `#!/bin/sh\nprintf '%s\\n' "$*" >> '${seen}'\nexec '${real}' "$@"\n`
  writeFileSync(join(tools, 'cast'), script, { mode: 0o755 })
  process.env.PATH = tools + ':' + PATH
  const say = (line) => text.push(line)
  const vault = await rehearse({ url, folder, times: TIMES, say }).finally(() => {
    process.env.PATH = PATH
  })
  const asked = readFileSync(seen, 'utf8').split('\n')
  const sent = asked.filter((line) => line.startsWith('send '))
  assert.equal(sent.length, 5) // the cap, two upgrades and two roles
  for (const line of sent) assert.match(line, / --chain 84532 /)
  const shown = text.join('\n')
  assert.match(shown, /the check refuses it: Wrong answer: vault cap/)
  assert.match(
    shown,
    new RegExp(`vault ${vault}, release 3, only for a rehearsal\nThe deployment is final`)
  )
  assert.match(shown, /^Release 2 is only for a rehearsal/m)
  const record = readRecord(recordPath(folder, true, 1))
  assert.deepEqual(
    record.upgrades.map(({ release }) => release),
    [2, 3]
  )
  assert.equal(record.release, 1) // what was deployed
  assert.equal(/127\.0\.0\.1|password/.test(JSON.stringify(record)), false)
  await assert.rejects(rehearse({ url, folder }), /An earlier rehearsal is here/)
})

test('the new code is created once, and only the admin makes the vault run it', async () => {
  const deployment = await copy.newDeployment({ hasSafe: true })
  const { options, run, deployer, safe, text } = deployment
  const upgrade = (changes) => prepareUpgrade({ ...options, release: 2, ...changes })
  await assert.rejects(upgrade(), /There is no record/)
  const { addresses } = await run()
  const { vault } = addresses
  const planned = createdAddress(deployer, 7)

  await assert.rejects(upgrade({ release: 1 }), /has no release 1/)
  await assert.rejects(upgrade({ release: 4 }), /has no release 4/)
  await assert.rejects(upgrade({ now: { cap: '5' } }), /Wrong answer: vault cap/)
  await assert.rejects(upgrade({ confirm: async () => vault }), /isn't the address of the new code/)
  assert.equal(await upgrade({ send: false }), undefined)
  assert.equal(await copy.count(deployer), 7)

  // The answer about the receipt is lost, and the next run finds the code that is already there.
  let isSent = false
  const proxy = await startProxy(copy.url, async ({ method }, forward) => {
    if (isSent) throw drop()
    isSent = method === 'eth_sendRawTransaction'
    return forward()
  })
  const node = await proxy.open()
  await assert.rejects(upgrade({ node }), /failed 3 times/).finally(proxy.stop)
  const nobody = () => assert.fail('nothing to type or sign')
  // Other code there is refused before the admin gets a transaction to sign.
  const other = await startProxy(copy.url, async ({ method, params }, forward) => {
    const answer = await forward()
    return method === 'eth_getCode' && same(params[0], planned) ? answer + '00' : answer
  })
  const changed = { node: await other.open(), sign: nobody, confirm: nobody }
  await assert
    .rejects(upgrade(changed), /Other code than the local build: release 2/)
    .finally(other.stop)
  assert.equal(text.join('\n').includes('Transaction for the upgrade admin'), false)
  assert.equal(await upgrade({ sign: nobody, confirm: nobody }), planned)
  assert.equal(await copy.count(deployer), 8)

  // It shows the transaction, and hasn't upgraded anything itself.
  const build = options.bundle.contracts.vaultCode
  const data = upgradeCall(build, planned)
  assert.ok(text.includes(`Transaction for the upgrade admin, ${safe}:`))
  assert.ok(text.includes('  to     ' + vault) && text.includes('  data   ' + data))
  const check = (bundle = options.bundle) => {
    const record = readRecord(recordPath(options.folder, true, 1))
    return checkBaseSepolia({ ...options, bundle, record })
  }
  assert.equal((await check()).release, 1)

  const transaction = { to: vault, data, gas: '0x2dc6c0' }
  await rpc(copy.url, 'anvil_impersonateAccount', deployer)
  await assert.rejects(send(copy.url, { ...transaction, from: deployer }), /reverted|failed/)
  await send(copy.url, { ...transaction, from: safe })
  assert.equal((await check()).release, 2)
  await assert.rejects(upgrade(), /already runs release 2/)

  // The check compares the code of the upgrade too.
  const { releases, ...rest } = options.bundle
  await assert.rejects(check({ ...rest, releases: {} }), /no code for release 2/)
  await assert.rejects(check({ ...rest, releases: { 2: releases[3] } }), /local build: release 2/)
})

test('another release takes the place of one that never arrived', async () => {
  const { options, run, deployer, safe } = await copy.newDeployment({ hasSafe: true })
  const { addresses } = await run()
  const path = recordPath(options.folder, true, 1)
  const planned = createdAddress(deployer, 7)
  const proxy = await startProxy(copy.url, ({ method }, forward) => {
    if (method === 'eth_sendRawTransaction') throw drop()
    return forward()
  })
  const lost = prepareUpgrade({ ...options, node: await proxy.open(), release: 2 })
  await assert.rejects(lost, /may not have been sent/).finally(proxy.stop)
  assert.equal(readRecord(path).upgrades[0].address, planned)

  assert.equal(await prepareUpgrade({ ...options, release: 3 }), planned)
  const data = upgradeCall(options.bundle.contracts.vaultCode, planned)
  await send(copy.url, { from: safe, to: addresses.vault, data, gas: '0x2dc6c0' })
  const record = readRecord(path)
  assert.equal((await checkBaseSepolia({ ...options, record })).release, 3)
  assert.equal(record.upgrades.length, 1)
})

test('a transaction that arrives after another release took its place leaves a way on', async () => {
  const { options, run, deployer, safe, text } = await copy.newDeployment({ hasSafe: true })
  const { addresses } = await run()
  const planned = createdAddress(deployer, 7)
  const stored = () => readRecord(recordPath(options.folder, true, 1))
  const check = () => checkBaseSepolia({ ...options, record: stored() })
  const upgrade = (release, more) => prepareUpgrade({ ...options, release, ...more })
  const install = (address) => {
    const data = upgradeCall(options.bundle.contracts.vaultCode, address)
    return send(copy.url, { from: safe, to: addresses.vault, data, gas: '0x2dc6c0' })
  }
  let first
  const losing = await startProxy(copy.url, ({ method, params }, forward) => {
    if (method !== 'eth_sendRawTransaction') return forward()
    first = params[0]
    throw drop()
  })
  const lost = upgrade(2, { node: await losing.open() })
  await assert.rejects(lost, /may not have been sent/).finally(losing.stop)
  // While release 3 is sent with the same nonce, the transaction of release 2 arrives.
  const late = await startProxy(copy.url, async ({ method }, forward) => {
    if (method === 'eth_sendRawTransaction') await rpc(copy.url, method, first).catch(() => {})
    return forward()
  })
  const second = upgrade(3, { node: await late.open() })
  await assert.rejects(second, /No receipt yet/).finally(late.stop)
  assert.deepEqual(
    stored().upgrades.map(({ release, address }) => [release, address]),
    [[3, planned]]
  )

  text.length = 0
  assert.equal((await check()).release, 1)
  const named = `Not compared: release 3 at ${planned}. The vault doesn't run it, and none of its transactions is on the chain`
  assert.ok(text.includes(named))

  // Until the nonce is used in a final block, the transaction could still arrive.
  await assert.rejects(upgrade(3), /No receipt yet/)
  await rpc(copy.url, 'anvil_mine', '0x80')
  assert.equal(await upgrade(2), createdAddress(deployer, 8))
  await install(createdAddress(deployer, 8))
  assert.equal((await check()).release, 2)
  assert.equal(await upgrade(3), createdAddress(deployer, 9))
  await install(createdAddress(deployer, 9))
  text.length = 0
  assert.equal((await check()).release, 3)
  assert.equal(text.join('\n').includes('Not compared'), false)
})

test('a creation that failed gets a new nonce once it is final', async () => {
  const { options, run, deployer } = await copy.newDeployment()
  await run()
  await prepareUpgrade({ ...options, release: 2 })
  const [{ attempts }] = readRecord(recordPath(options.folder, true, 1)).upgrades
  const failed = await startProxy(copy.url, async ({ method, params }, forward) => {
    const answer = await forward()
    const isFirst = method === 'eth_getTransactionReceipt' && attempts.includes(params[0])
    return isFirst ? { ...answer, status: '0x0' } : answer
  })
  try {
    const again = { ...options, node: await failed.open(), release: 2 }
    await assert.rejects(prepareUpgrade(again), /The transaction of vaultCode failed/)
    await rpc(copy.url, 'anvil_mine', '0x80')
    assert.equal(await prepareUpgrade(again), createdAddress(deployer, 8))
  } finally {
    failed.stop()
  }
})

test('code that the vault runs is compared in full, also without a transaction', async () => {
  const { options, run, deployer } = await copy.newDeployment()
  await run()
  const { vault } = readRecord(recordPath(options.folder, true, 1)).addresses
  await prepareUpgrade({ ...options, release: 2 })
  const record = readRecord(recordPath(options.folder, true, 1))
  const [second] = record.upgrades
  const check = (...upgrades) => checkBaseSepolia({ ...options, record: { ...record, upgrades } })
  const unknown = ['0x' + '12'.repeat(32)]
  assert.equal((await check({ ...second, attempts: unknown })).release, 1)

  await rpc(copy.url, 'anvil_setStorageAt', vault, SLOT, '0x' + word(second.address))
  assert.equal((await check(second)).release, 2)
  for (const attempts of [[], unknown]) {
    const expected = /The record has another transaction: release 2$/
    await assert.rejects(check({ ...second, attempts }), expected)
  }
  await assert.rejects(
    check({ ...second, release: 3 }),
    /another release for the code of the vault/
  )
  // Another entry with the release that the vault runs, at an address without code.
  const other = { ...second, nonce: 50, address: createdAddress(deployer, 50), attempts: [] }
  await assert.rejects(check(second, other), /Other code than the local build: release 2$/)
  await rpc(copy.url, 'anvil_setCode', second.address, answerWith(2))
  await assert.rejects(check(second), /Other code than the local build: release 2$/)
})

test('after a retry it shows the release that it checked, which is not the last in the record', async () => {
  const { options, run, text } = await copy.newDeployment()
  await run()
  const upgrade = (release) => prepareUpgrade({ ...options, release })
  const second = await upgrade(2)
  const third = await upgrade(3)
  text.length = 0
  assert.equal(await upgrade(2), second)
  assert.match(text.join('\n'), new RegExp(`^The new code is at ${second}, compared with`, 'm'))
  assert.equal(text.join('\n').includes(third), false)
  assert.equal(readRecord(recordPath(options.folder, true, 1)).upgrades.at(-1).address, third)
})

test('the check compares the running code with the release that the vault reports', async () => {
  const { options, run, deployer } = await copy.newDeployment()
  const record = await run()
  const { settings, bundle } = options
  const { vault } = record.addresses
  const check = (upgrades) => checkBaseSepolia({ ...options, record: { ...record, upgrades } })
  /** Makes the vault run this code, at the address of the deployer's next contract. */
  const start = async (build, end = '') => {
    const nonce = await copy.count(deployer)
    const address = createdAddress(deployer, nonce)
    const at = { ...record.addresses, vaultCode: address }
    await rpc(copy.url, 'anvil_setCode', address, vaultCode(build, settings, at) + end)
    await rpc(copy.url, 'anvil_setStorageAt', vault, SLOT, '0x' + word(address))
    return { address, nonce, attempts: [] }
  }
  // Other code that says it is release 1. No number in the record can hide it.
  const changed = await start(bundle.contracts.vaultCode, '00')
  await assert.rejects(check([]), /The vault runs other code/)
  for (const release of [1, 2, 3]) {
    const expected = /Other code than the local build: release 1$/
    await assert.rejects(check([{ release, ...changed }]), expected, `recorded as ${release}`)
  }
  // The right code of release 2, under another number.
  const second = await start(bundle.releases[2])
  for (const release of [1, 3]) {
    const expected = /The record has another release for the code of the vault, which is 2$/
    await assert.rejects(check([{ release, ...second }]), expected, `recorded as ${release}`)
  }
})

test('the check compares every upgrade in the record with the chain and the bundle', async () => {
  const { options, run } = await copy.newDeployment()
  await run()
  await prepareUpgrade({ ...options, release: 2 })
  await prepareUpgrade({ ...options, release: 3 })
  const record = readRecord(recordPath(options.folder, true, 1))
  const check = (upgrades) => checkBaseSepolia({ ...options, record: { ...record, upgrades } })
  assert.equal((await check(record.upgrades)).release, 1)
  const [second, third] = record.upgrades
  for (const [change, expected] of [
    [{ address: third.address }, /The record has another address for release 2$/],
    [{ nonce: third.nonce }, /The record has another address for release 2$/],
    [{ release: 1 }, /Other code than the local build: release 1$/],
    [{ release: 3 }, /Other code than the local build: release 3$/],
    [{ release: 4 }, /contracts.json has no code for release 4$/],
    [{ attempts: third.attempts }, /The record has another transaction: release 2$/],
  ]) {
    await assert.rejects(check([{ ...second, ...change }, third]), expected, JSON.stringify(change))
  }
  // A transaction that never arrived left no code.
  const lost = { ...second, nonce: 50, address: createdAddress(record.deployer, 50) }
  assert.equal((await check([lost, third])).release, 1)
})

test('only settings that an admin can change are accepted with --now', () => {
  assert.deepEqual(changedSettings(['cap=5', 'maxDeposit=6']), { cap: '5', maxDeposit: '6' })
  for (const name of ['version', 'token', 'configId', 'settingsMax', 'deployer', 'other']) {
    assert.throws(() => changedSettings([name + '=1']), /No admin can change this setting/)
  }
})

// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-078
//
// The rehearsal of the whole route, and what the upgrade command refuses. Everything on a local chain that
// looks like Base Sepolia. Run it with `pnpm local:test`.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { createdAddress, rpc, same, send } from './chain.mjs'
import { readRecord, recordPath } from './record.mjs'
import { rehearse } from './rehearse.mjs'
import { changedSettings, checkBaseSepolia } from './sepolia.mjs'
import { drop, startCopy, startProxy, TIMES } from './test-copy.mjs'
import { prepareUpgrade, upgradeCall } from './upgrade.mjs'

let copy
before(async () => {
  copy = await startCopy()
})
after(() => copy?.stop())

test('the whole rehearsal: deploy, change a setting, upgrade twice, hand over, check', async () => {
  const text = []
  const folder = copy.bundleFolder
  const url = copy.url
  const vault = await rehearse({ url, folder, times: TIMES, say: (line) => text.push(line) })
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

test('only settings that an admin can change are accepted with --now', () => {
  assert.deepEqual(changedSettings(['cap=5', 'maxDeposit=6']), { cap: '5', maxDeposit: '6' })
  for (const name of ['version', 'token', 'configId', 'settingsMax', 'deployer', 'other']) {
    assert.throws(() => changedSettings([name + '=1']), /No admin can change this setting/)
  }
})

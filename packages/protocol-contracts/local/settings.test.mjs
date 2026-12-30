// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-074
//
// The committed settings for Base Sepolia, and every setting that the route refuses. No chain. Run it with
// `pnpm local:test`.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { keccak } from './chain.mjs'
import {
  BASE_SEPOLIA,
  checkBaseSepoliaSettings,
  checkSettings,
  PUBLIC_ACCOUNTS,
  testEncryptionKey,
  withStandIn,
} from './settings.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url))
const committed = JSON.parse(read('settings.base-sepolia.json').toString('utf8'))

// Addresses that nobody uses, with a right checksum.
const DEPLOYER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const SAFE = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359'
const OTHER = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB'
/** With a Safe as both admins. The committed settings have the deployer there. */
const filled = { ...committed, deployer: DEPLOYER, settingsAdmin: SAFE, upgradeAdmin: SAFE }
const accepts = (settings) => assert.equal(checkBaseSepoliaSettings(settings), settings)
const refuses = (change, expected) =>
  assert.throws(() => checkBaseSepoliaSettings({ ...filled, ...change }), expected)

test('the committed settings are exactly these', () => {
  // It deploys the vault, and is both admins.
  const OWNER = '0x1bAc61ec234B54EBAF7C293894cc2232da5E284F'
  assert.deepEqual(committed, {
    // The amounts are in the smallest unit of USDC, which has six decimals.
    chainId: 84532,
    deployer: OWNER,
    token: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    settingsMax: '10000000000', // 10,000 USDC
    cap: '10000000000', // 10,000 USDC
    maxDeposit: '1000000000', // 1,000 USDC
    version: 1,
    configId: keccak('0x' + read('../test/vectors/config.json').toString('hex')),
    approvalsPublisher: '0xc3f61E920ed77C098Cb81FDF0FCc448E4DA79a35',
    approvalsEncryptionKey: '0x761e9adb8089040bfa124303163133576fdce6d2d857ab808e9a21e2dafa5f59',
    settingsAdmin: OWNER,
    upgradeAdmin: OWNER,
  })
  const usdc = '0x036CbD53842c5426634e7929541eC2318f3dCF7e'
  assert.deepEqual(BASE_SEPOLIA, { chainId: committed.chainId, usdc })
})

test('one account has several roles only when the settings name it in each', () => {
  accepts(committed)
  accepts(filled)
  accepts({ ...filled, settingsAdmin: DEPLOYER })
  accepts({ ...filled, upgradeAdmin: DEPLOYER })
  for (const name of Object.keys(committed)) {
    const { [name]: _, ...rest } = committed
    const expected = new RegExp('Wrong or missing setting: ' + name)
    assert.throws(() => checkBaseSepoliaSettings(rest), expected)
    assert.throws(() => checkBaseSepoliaSettings({ ...committed, [name]: null }), expected)
  }
})

test('a stand-in takes the place of the deployer and of nobody else', () => {
  const { deployer, settingsAdmin, upgradeAdmin, ...others } = committed
  assert.deepEqual([settingsAdmin, upgradeAdmin], [deployer, deployer])
  const all = { deployer: OTHER, settingsAdmin: OTHER, upgradeAdmin: OTHER }
  assert.deepEqual(withStandIn(committed, OTHER), { ...others, ...all })
  assert.deepEqual(withStandIn(filled, OTHER), { ...filled, deployer: OTHER })
})

test('every address needs its EIP-55 checksum, on every chain', () => {
  const wrongCase = (address) => {
    const i = address.search(/[a-f]/)
    return address.slice(0, i) + address[i].toUpperCase() + address.slice(i + 1)
  }
  for (const name of ['deployer', 'approvalsPublisher', 'settingsAdmin', 'upgradeAdmin', 'token']) {
    const expected = new RegExp(`Refused: ${name} has no EIP-55 checksum`)
    for (const wrong of [
      filled[name].toLowerCase(),
      '0x' + filled[name].slice(2).toUpperCase(),
      wrongCase(filled[name]),
    ]) {
      refuses({ [name]: wrong }, expected)
      assert.throws(() => checkSettings({ ...filled, [name]: wrong }), expected)
    }
  }
})

test('only Base Sepolia and its USDC', () => {
  refuses({ chainId: 8453 }, /chainId must be 84532/)
  refuses({ chainId: 1 }, /chainId must be 84532/)
  refuses({ token: 'test' }, /test USDC is for a local chain only/)
  refuses({ token: OTHER }, /token must be 0x036CbD/)
})

test('no account has two roles that exclude each other, and the token has none', () => {
  for (const name of ['settingsAdmin', 'upgradeAdmin']) {
    refuses(
      { [name]: filled.approvalsPublisher },
      new RegExp('approvalsPublisher is also the ' + name)
    )
  }
  refuses({ approvalsPublisher: DEPLOYER }, /approvalsPublisher is also the deployer/)
  for (const name of ['deployer', 'approvalsPublisher', 'settingsAdmin', 'upgradeAdmin']) {
    refuses({ [name]: filled.token }, new RegExp(name + ' is the token'))
  }
})

test('no public test account and no public encryption key', () => {
  const phrase = 'test test test test test test test test test test test junk'
  const args = ['wallet', 'derive', phrase, '--accounts', '20']
  const text = execFileSync('cast', args, { encoding: 'utf8', stdio: 'pipe' })
  assert.deepEqual(PUBLIC_ACCOUNTS, text.match(/0x[0-9a-fA-F]{40}\b/g))
  for (const account of PUBLIC_ACCOUNTS) refuses({ deployer: account }, /deployer is a public test/)
  for (const name of ['approvalsPublisher', 'settingsAdmin', 'upgradeAdmin']) {
    refuses({ [name]: PUBLIC_ACCOUNTS[9] }, new RegExp(name + ' is a public test account'))
  }

  assert.match(testEncryptionKey(), /^0xf77ff4b1\w{48}febbde09$/)
  refuses({ approvalsEncryptionKey: testEncryptionKey() }, /everyone has the private key/)
})

test('the other rules of every chain still count', () => {
  refuses({ privateKey: '0x00' }, /Unknown setting/)
  refuses({ configId: '0x' + '11'.repeat(32) }, /configId is 0x11/)
  refuses({ cap: '10000000001' }, /cap is above settingsMax/)
  refuses({ version: 0 }, /Wrong or missing setting: version/)
})

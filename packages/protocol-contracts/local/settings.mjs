// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-062
//
// What the settings of a deployment must be: the rules for every chain, and the stricter ones for Base
// Sepolia. Nothing here talks to a node.
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { checksummed, keccak, same } from './chain.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const WORD = /^0x[0-9a-f]{64}$/
export const ZERO = '0x' + '0'.repeat(40)

/** The only public network this folder can deploy to, and its USDC, from the list of Circle, its issuer. */
export const BASE_SEPOLIA = {
  chainId: 84532,
  usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
}

/** The first twenty accounts of anvil's standard phrase. Everyone has their keys. */
export const PUBLIC_ACCOUNTS = [
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
  '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
  '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
  '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f',
  '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720',
  '0xBcd4042DE499D14e55001CcbB24a551F3b954096',
  '0x71bE63f3384f5fb98995898A86B02Fb2426c5788',
  '0xFABB0ac9d68B0B445fB7357272Ff202C5651694a',
  '0x1CBd3b2770909D4e10f157cABC84C7264073C9Ec',
  '0xdF3e18d64BC6A983f673Ab319CCaE4f1a57C7097',
  '0xcd3B766CCDd6AE721141F452C550Ca635964ce71',
  '0x2546BcD3c84621e976D8185a91A922aE77ECEc30',
  '0xbDA5747bFD65F08deb54cb465eB87D40e51B197E',
  '0xdD2FD4581271e230360230F9337D5c0430Bf44C0',
  '0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199',
]

/**
 * The X25519 public key of the private key made of 32 bytes 0x0a, which everyone knows. The local settings
 * use it, and Base Sepolia refuses it.
 */
export function testEncryptionKey() {
  const header = Buffer.from('302e020100300506032b656e04220420', 'hex')
  const key = Buffer.concat([header, Buffer.alloc(32, 0x0a)])
  const pair = createPrivateKey({ key, format: 'der', type: 'pkcs8' })
  const encoded = createPublicKey(pair).export({ format: 'der', type: 'spki' })
  return '0x' + encoded.subarray(-32).toString('hex')
}

/** Who has a role, in the order in which the messages name them. */
const ROLES = ['deployer', 'approvalsPublisher', 'settingsAdmin', 'upgradeAdmin']

const isAmount = (value) => /^(0|[1-9][0-9]*)$/.test(value) && BigInt(value) < 2n ** 128n
const FORMAT = {
  chainId: (value) => Number.isSafeInteger(value) && value > 0,
  deployer: (value) => ADDRESS.test(value) && !same(value, ZERO),
  token: (value) => value === 'test' || (ADDRESS.test(value) && !same(value, ZERO)),
  settingsMax: (value) => isAmount(value) && BigInt(value) !== 0n,
  cap: isAmount,
  maxDeposit: isAmount,
  version: (value) => Number.isSafeInteger(value) && value > 0,
  configId: (value) => WORD.test(value) && BigInt(value) !== 0n,
  approvalsPublisher: (value) => ADDRESS.test(value), // zero means none
  approvalsEncryptionKey: (value) => WORD.test(value) && BigInt(value) !== 0n,
  settingsAdmin: (value) => ADDRESS.test(value) && !same(value, ZERO),
  upgradeAdmin: (value) => ADDRESS.test(value) && !same(value, ZERO),
}

/**
 * A file with public values is in the workspace, and next to this one in a bundle. The workspace comes
 * first, so a stray file in `local/` never counts.
 */
export function publicFile(name) {
  const path = [join(here, '../test/vectors', name), join(here, name)].find(existsSync)
  if (!path) throw new Error(`The file ${name} is missing`)
  return readFileSync(path)
}

/**
 * Refuses any `configId` that isn't the Keccak-256 of the exact bytes of the configuration file. It can't
 * notice when the file and the setting are changed together.
 */
export function requireConfigId({ configId }) {
  const found = keccak('0x' + publicFile('config.json').toString('hex'))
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
  for (const name of [...ROLES, 'token']) {
    if (settings[name] !== 'test' && settings[name] !== checksummed(settings[name])) {
      throw new Error(`Refused: ${name} has no EIP-55 checksum, or a wrong one`)
    }
  }
  for (const name of ['cap', 'maxDeposit']) {
    if (BigInt(settings[name]) > BigInt(settings.settingsMax)) {
      throw new Error(`Refused: ${name} is above settingsMax`)
    }
  }
  for (const name of ['settingsAdmin', 'upgradeAdmin']) {
    if (same(settings.approvalsPublisher, settings[name])) {
      throw new Error(`Refused: approvalsPublisher is also the ${name}`)
    }
  }
  requireConfigId(settings)
  return settings
}

/** What the committed settings leave open, with what belongs there. */
const TO_FILL_IN = {
  deployer: 'the address of the keystore that signs',
  token: `the USDC of Circle, ${BASE_SEPOLIA.usdc}`,
  approvalsEncryptionKey: 'the public key of the approvals service',
  settingsAdmin: 'the address of the Safe',
  upgradeAdmin: 'the address of the Safe',
}

/** The stricter rules. They are the same for Base Sepolia and for a copy of it. */
export function checkBaseSepoliaSettings(settings) {
  const open = Object.keys(TO_FILL_IN).filter((name) => settings[name] === null)
  if (open.length) {
    const list = open.map((name) => `${name} (${TO_FILL_IN[name]})`).join(', ')
    throw new Error('Not ready: fill in these settings first: ' + list)
  }
  if (settings.token === 'test') {
    throw new Error('Refused: the test USDC is for a local chain only')
  }
  checkSettings(settings)
  const { chainId, usdc } = BASE_SEPOLIA
  if (settings.chainId !== chainId) throw new Error('Refused: chainId must be ' + chainId)
  if (settings.token !== usdc) throw new Error('Refused: token must be ' + usdc)
  for (const name of ROLES) {
    if (same(settings[name], settings.token)) throw new Error(`Refused: ${name} is the token`)
    if (PUBLIC_ACCOUNTS.some((account) => same(account, settings[name]))) {
      throw new Error(`Refused: ${name} is a public test account, and everyone has its key`)
    }
    if (name !== 'deployer' && same(settings[name], settings.deployer)) {
      throw new Error(`Refused: ${name} is also the deployer`)
    }
  }
  if (same(settings.approvalsEncryptionKey, testEncryptionKey())) {
    throw new Error('Refused: everyone has the private key of this approvalsEncryptionKey')
  }
  return settings
}

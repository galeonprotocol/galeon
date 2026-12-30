// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-072
//
// Runs the whole route for Base Sepolia on a copy of it: deploys, checks, changes a setting, upgrades twice,
// hands both admin roles over and checks again. Start the copy first, in another terminal:
//
//   anvil --fork-url https://sepolia.base.org
//   node rehearse.mjs [--rpc http://127.0.0.1:8545] [--only-deploy]
//
// It only talks to anvil on 127.0.0.1. A new account with a keystore and password of its own takes the place of
// the deployer, and has the same roles. In the last step a contract that does nothing takes the place of a Safe,
// and anvil sends in its name. So it doesn't rehearse the signatures of a Safe, or a person who types. Everything
// it makes is in rehearsal/.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import { checksummed, requireLocalAnvil, rpc, send, word } from './chain.mjs'
import { readBundle } from './deploy.mjs'
import { openBaseSepolia } from './network.mjs'
import { readRecord, recordPath } from './record.mjs'
import { checkBaseSepolia, deployToBaseSepolia } from './sepolia.mjs'
import { BASE_SEPOLIA, withStandIn } from './settings.mjs'
import { castSigner } from './signer.mjs'
import { prepareUpgrade, upgradeCall } from './upgrade.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const ONE_ETHER = '0xde0b6b3a7640000'
const LOWER_CAP = 5_000_000000n
/** More blocks than anvil keeps behind before it calls one final. */
const MANY_BLOCKS = '0x80'

/** A new key in an encrypted keystore, for this copy only. Its password is in a file next to it. */
export function makeKeystore(folder) {
  const password = randomBytes(24).toString('hex')
  const file = join(folder, 'password')
  writeFileSync(file, password, { mode: 0o600, flag: 'wx' })
  const text = execFileSync('cast', ['wallet', 'new', folder, 'keystore'], {
    env: { ...process.env, CAST_PASSWORD: password },
    encoding: 'utf8',
    stdio: 'pipe',
  })
  const [deployer] = text.match(/0x[0-9a-fA-F]{40}/)
  return { deployer, options: ['--keystore', join(folder, 'keystore'), '--password-file', file] }
}

/** Money for the deployer, and a contract at a new address that stands in for the Safe. */
export async function prepareCopy(url, deployer) {
  await requireLocalAnvil(url)
  const safe = checksummed('0x' + randomBytes(20).toString('hex'))
  await rpc(url, 'anvil_setBalance', deployer, ONE_ETHER)
  await rpc(url, 'anvil_setBalance', safe, ONE_ETHER)
  await rpc(url, 'anvil_setCode', safe, '0x00')
  await rpc(url, 'anvil_impersonateAccount', safe)
  return safe
}

export async function rehearse(options) {
  const { url, folder = here, onlyDeploy = false, say = console.log, times } = options
  await requireLocalAnvil(url)
  const work = join(folder, 'rehearsal')
  const bundle = readBundle(folder)
  const file = readFileSync(join(folder, 'settings.base-sepolia.json'), 'utf8')
  const path = recordPath(folder, true, JSON.parse(file).version)
  if (existsSync(work) || existsSync(path)) {
    throw new Error(`An earlier rehearsal is here. Move ${work} and ${path} away first`)
  }
  mkdirSync(work)
  const { deployer, options: keystore } = makeKeystore(work)
  const safe = await prepareCopy(url, deployer)
  const settings = withStandIn(JSON.parse(file), deployer)
  writeFileSync(join(work, 'settings.json'), JSON.stringify(settings, null, 2) + '\n')

  const node = await openBaseSepolia(url, true)
  let planned
  const common = {
    ...{ node, copy: true, send: true, settings, bundle, folder, times },
    sign: castSigner(keystore),
    say: (text) => {
      planned = text.match(/^(?:Planned vault|New code, release \d+): (0x\w{40})$/)?.[1] ?? planned
      say(text)
    },
    confirm: async () => planned,
  }
  const title = (text) => say('\n== ' + text)
  title('Deploy')
  const { addresses } = await deployToBaseSepolia(common)
  if (onlyDeploy) return addresses.vault

  const { vaultCode: build } = bundle.contracts
  const { vault } = addresses
  /** Signs and sends as the guide does, and fails if the vault refuses it. */
  const asAdmin = (data) => {
    const chain = ['--chain', String(BASE_SEPOLIA.chainId)]
    const args = ['send', vault, data, ...chain, '--rpc-url', url, '--json', ...keystore]
    const receipt = JSON.parse(execFileSync('cast', args, { encoding: 'utf8', stdio: 'pipe' }))
    if (Number(receipt.status) !== 1) throw new Error('The vault refused the call of the admin')
    return receipt.transactionHash
  }
  const callOf = (signature, value) => '0x' + build.selectors[signature] + word(value)
  const check = (now) => checkBaseSepolia({ ...common, record: readRecord(path), now })
  title('Check')
  await check()
  title('The admin lowers the cap')
  asAdmin(callOf('setCap(uint256)', LOWER_CAP))
  const noticed = await check().then(
    () => 'nothing',
    (error) => error.message
  )
  if (noticed !== 'Wrong answer: vault cap') throw new Error('The check noticed: ' + noticed)
  say('Without --now the check refuses it: ' + noticed)
  const now = { cap: String(LOWER_CAP) }
  await check(now)
  for (const release of [2, 3]) {
    title('Upgrade to release ' + release)
    const address = await prepareUpgrade({ ...common, now, release })
    say('The admin sent it: ' + asAdmin(upgradeCall(build, address)))
    const running = await check(now)
    if (running.release !== release) throw new Error('The vault runs another release')
  }
  title('Both admin roles move to a contract')
  for (const role of ['SettingsAdmin', 'UpgradeAdmin']) {
    asAdmin(callOf(`name${role}(address)`, safe))
    await send(url, { from: safe, to: vault, data: '0x' + build.selectors[`accept${role}()`] })
  }
  Object.assign(now, { settingsAdmin: safe, upgradeAdmin: safe })
  title('Check once it is final')
  await rpc(url, 'anvil_mine', MANY_BLOCKS)
  const { isFinal } = await check(now)
  if (!isFinal) throw new Error('The deployment is not final after many blocks')
  say('\nThe rehearsal passed. Vault: ' + vault)
  return vault
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      rpc: { type: 'string', default: 'http://127.0.0.1:8545' },
      'only-deploy': { type: 'boolean', default: false },
    },
  })
  rehearse({ url: values.rpc, onlyDeploy: values['only-deploy'] }).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

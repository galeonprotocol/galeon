// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-071
//
// Rehearses an upgrade of the vault on Base Sepolia, or on a copy of it. The guide is BASE-SEPOLIA.md.
//
//   node upgrade.mjs --network base-sepolia --settings <file> --release 2      simulates and sends nothing
//   ... --send --account <name>    creates the new code, and shows the transaction for the upgrade admin
//
// It takes --copy, --stand-in, --keystore and --now as sepolia.mjs does. The new code has no power by itself.
// Only the upgrade admin can make the vault run it, so this never upgrades anything on its own.
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import { createdAddress, hex, rpc, same, word } from './chain.mjs'
import { fixedWords, vaultCode } from './deploy.mjs'
import { nextNonce, readMoney, requireNothingPending, settledReceipt } from './network.mjs'
import { readRecord, recordPath, saveRecord } from './record.mjs'
import { requireMoney, showMoney } from './screen.mjs'
import { changedSettings, checkBaseSepolia, openCommand, OPTIONS } from './sepolia.mjs'
import { sendStep, settle } from './steps.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const GAS = 7e6

const codeAt = (build, settings, at, address) =>
  vaultCode(build, settings, { ...at, vaultCode: address })

/** The call that the upgrade admin has to make: `upgradeToAndCall` with the new code, and no call to it. */
export const upgradeCall = (build, address) =>
  '0x' + build.selectors['upgradeToAndCall(address,bytes)'] + [address, 64, 0].map(word).join('')

/** The upgrade by the admin, after `creation` if the code doesn't exist yet, and what the vault says then. */
async function simulateUpgrade(node, { settings, record, build, address, release, creation }) {
  const { vault } = record.addresses
  const read = (name) => ({ to: vault, data: '0x' + build.selectors[name + '()'] })
  const calls = [
    ...(creation ? [{ from: settings.deployer, data: creation, gas: hex(GAS) }] : []),
    { from: settings.upgradeAdmin, to: vault, data: upgradeCall(build, address), gas: hex(GAS) },
    read('release'),
    read('implementation'),
  ]
  const last = await rpc(node, 'eth_blockNumber')
  const [block] = await rpc(node, 'eth_simulateV1', { blockStateCalls: [{ calls }] }, last)
  const failed = block.calls.find(({ status }) => status !== '0x1')
  if (failed) {
    throw new Error('The simulated upgrade failed: ' + (failed.error?.message ?? 'no reason'))
  }
  const answers = block.calls.map(({ returnData }) => returnData)
  if (creation && !same(answers[0], codeAt(build, settings, record.addresses, address))) {
    throw new Error('Other code than the local build')
  }
  if (!same(answers.at(-2), '0x' + word(release)) || !same(answers.at(-1), '0x' + word(address))) {
    throw new Error('After the simulated upgrade the vault runs other code')
  }
}

/**
 * Whether none of these transactions can create its code any more: a final block has used their nonce, for one that
 * failed or for something else. Then the code needs a new nonce.
 */
async function isOver(node, deployer, { nonce, attempts }) {
  if ((await nextNonce(node, deployer, 'finalized')) <= nonce) return false
  for (const hash of attempts) {
    if ((await settledReceipt(node, hash))?.status === '0x1') return false
  }
  return true
}

function showTransaction(say, admin, vault, build, address) {
  say(`Transaction for the upgrade admin, ${admin}:`)
  say('  to     ' + vault)
  say('  value  0')
  say('  data   ' + upgradeCall(build, address))
}

/** Creates the code of a release, or finds the one that an earlier run created. Returns its address. */
export async function prepareUpgrade(options) {
  const { node, settings, bundle, folder = here, copy, release, now = {}, times } = options
  const { send, sign, confirm, say } = options
  const build = bundle.releases?.[release]
  if (!build) throw new Error('contracts.json has no release ' + release)
  const path = recordPath(folder, copy, settings.version)
  const record = readRecord(path)
  if (!record) throw new Error('There is no record at ' + path)
  const running = await checkBaseSepolia({ ...options, record })
  if (release <= running.release) {
    throw new Error(`Refused: the vault already runs release ${running.release}`)
  }
  if (build.isRehearsal) say(`Release ${release} is only for a rehearsal, not a real release`)
  const { deployer } = settings
  const admins = { ...settings, ...now }
  const planAt = (nonce) => {
    const address = createdAddress(deployer, nonce)
    const data = build.creationCode + fixedWords(settings, record.addresses)
    const steps = [{ name: 'vaultCode', nonce, gas: GAS, data }]
    return { settings, at: { vaultCode: address }, steps, address }
  }

  const earlier = record.upgrades?.find((upgrade) => upgrade.release === release)
  if (earlier && !(await isOver(node, deployer, earlier))) {
    const plan = planAt(earlier.nonce)
    const receipts = await settle(node, plan, { vaultCode: earlier.attempts }, times)
    if (receipts.vaultCode) return ready(plan.address)
  }
  const plan = planAt(await requireNothingPending(node, deployer))
  const [step] = plan.steps
  await simulateUpgrade(node, {
    ...{ settings: admins, record, build, release },
    ...{ address: plan.address, creation: step.data },
  })
  say(`New code, release ${release}: ${plan.address}`)
  const money = await readMoney(node, deployer, plan.steps)
  showMoney(say, deployer, money)
  requireMoney(money)
  if (!send) {
    say('Simulated and checked. Nothing was sent. Add --send to create the new code')
    return
  }
  const typed = await confirm('Type the address of the new code to create it: ')
  if (typed.trim() !== plan.address) {
    throw new Error("Refused: that isn't the address of the new code. Nothing was sent")
  }
  if ((await nextNonce(node, deployer)) !== step.nonce) {
    throw new Error(
      'Refused: the deployer has sent something in the meantime. Nothing was sent now'
    )
  }
  const attempts = earlier?.nonce === step.nonce ? [...earlier.attempts] : []
  const keep = (hash) => {
    attempts.push(hash)
    // Code of another release with this nonce hasn't arrived, and would have the same address.
    const others = (record.upgrades ?? []).filter(
      (upgrade) => upgrade.release !== release && upgrade.nonce !== step.nonce
    )
    const entry = { release, address: plan.address, nonce: step.nonce, attempts }
    record.upgrades = [...others, entry]
    saveRecord(path, record)
    say('  ' + hash)
    return attempts
  }
  await sendStep(node, plan, step, { price: money.price, sign, keep, times })
  return ready(plan.address)

  async function ready(address) {
    const code = await rpc(node, 'eth_getCode', address, await rpc(node, 'eth_blockNumber'))
    if (!same(code, codeAt(build, settings, record.addresses, address))) {
      throw new Error('Other code than the local build: release ' + release)
    }
    await simulateUpgrade(node, { settings: admins, record, build, release, address })
    say(
      `The new code is at ${address}, compared with the build, and its upgrade works in a simulation`
    )
    showTransaction(say, admins.upgradeAdmin, record.addresses.vault, build, address)
    return address
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      ...OPTIONS,
      release: { type: 'string' },
      now: { type: 'string', multiple: true, default: [] },
    },
  })
  if (!/^[1-9]\d*$/.test(values.release ?? '')) throw new Error('Name the release with --release')
  const command = await openCommand(values)
  const now = changedSettings(values.now)
  await prepareUpgrade({ ...command, now, release: Number(values.release) })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

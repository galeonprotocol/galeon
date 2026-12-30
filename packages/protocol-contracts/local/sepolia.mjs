// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-070
//
// Deploys the vault to Base Sepolia, or to a copy of it on this machine. For test money only. The guide is
// BASE-SEPOLIA.md.
//
//   node deploy.mjs --network base-sepolia --settings <file>           simulates and sends nothing
//   ... --send --account <name>     the same, then asks for the vault's address, and deploys
//   ... --check                     checks what the record says, and whether it is final
//
//   --copy               the node is anvil on 127.0.0.1, with a copy of Base Sepolia
//   --stand-in <address> with --copy, another account in the deployer's place and in each of its roles
//   --keystore <file>    instead of --account, for a keystore in another place
//   --record <file>      with --check, a record in another place
//   --now cap=5000       with --check, a setting that an admin has changed since. Can be repeated
//
// The address of the node comes from BASE_SEPOLIA_RPC_URL. No other public network is possible.
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { hex, rpc } from './chain.mjs'
import {
  check,
  checkRecord,
  compareCodes,
  planFrom,
  readBundle,
  recordOf,
  sha256,
  simulate,
} from './deploy.mjs'
import {
  finality,
  nextNonce,
  openBaseSepolia,
  readMoney,
  requireAccounts,
  requireNoOtherVault,
  requireNothingPending,
  RPC_VARIABLE,
} from './network.mjs'
import {
  addAttempt,
  createRecord,
  finishedRecord,
  isFinished,
  readRecord,
  recordPath,
  requireSamePlan,
  saveRecord,
} from './record.mjs'
import { requireMoney, showPlan } from './screen.mjs'
import { checkBaseSepoliaSettings, withStandIn } from './settings.mjs'
import { castSigner, keystoreOptions } from './signer.mjs'
import { sendStep, settle } from './steps.mjs'

const here = dirname(fileURLToPath(import.meta.url))

/** Compares the code that is on the chain already with the build. */
async function compareDone(node, plan, contracts, receipts) {
  const steps = plan.steps.filter(({ name }) => receipts[name])
  if (!steps.length) return
  const tag = receipts[steps.at(-1).name].blockNumber
  const codes = {}
  for (const { name } of steps) codes[name] = await rpc(node, 'eth_getCode', plan.at[name], tag)
  compareCodes(plan, contracts, codes, steps)
}

/** The last checks. The record is only finished when all of them pass. */
async function finish({ node, plan, contracts, path, record, receipts, say }) {
  const { blockNumber, blockHash } = receipts.vault
  const block = Number(blockNumber)
  try {
    const codes = await check(node, plan, contracts, block, true, hex(block))
    codes.token = await rpc(node, 'eth_getCode', plan.at.token, hex(block))
    const hashes = Object.entries(receipts).map(([name, r]) => [name, r.transactionHash])
    const result = recordOf(plan, block, codes, Object.fromEntries(hashes))
    const done = finishedRecord(record, result, blockHash)
    saveRecord(path, done)
    say(`Deployed and checked. Vault: ${plan.at.vault}, from block ${block}`)
    say(`Record: ${path}`)
    return done
  } catch (error) {
    throw new Error(
      `The vault exists at ${plan.at.vault}, but a check failed, so don't use it: ${error.message}. Run the same command again to repeat the checks`
    )
  }
}

/**
 * Simulates, and with `send` deploys or continues. `confirm` gives what the operator types, `sign` a signed
 * transaction. Returns the finished record, or nothing without `send`.
 */
export async function deployToBaseSepolia(options) {
  const { node, copy, settings, bundle, folder = here, send, sign, confirm, say, times } = options
  const { contracts, commit, sha256: bundleSha256 } = bundle
  checkBaseSepoliaSettings(settings)
  if (!commit) throw new Error('Refused: contracts.json names no commit. Export it without changes')
  const path = recordPath(folder, copy, settings.version)
  let record = readRecord(path)
  if (record && isFinished(record)) {
    throw new Error(`Refused: version ${settings.version} is already deployed. Record: ${path}`)
  }
  await requireAccounts(node, settings)
  const tag = await rpc(node, 'eth_blockNumber')
  const start = record ? record.firstNonce : await nextNonce(node, settings.deployer, tag)
  const plan = planFrom(settings, contracts, start)
  const { deployer } = settings

  let receipts = {}
  if (record) {
    requireSamePlan(record, { plan, copy, commit, bundleSha256 })
    receipts = await settle(node, plan, record.attempts, times)
  } else {
    await requireNoOtherVault(node, settings, contracts, start, tag)
  }
  const done = Object.keys(receipts).length
  const steps = plan.steps.slice(done)
  if (record) say(`Continuing: ${done} of ${plan.steps.length} contracts are deployed`)
  if (!steps.length) return finish({ node, plan, contracts, path, record, receipts, say })

  const nonce = await requireNothingPending(node, deployer)
  if (nonce !== steps[0].nonce) {
    throw new Error(
      'The node is behind, or the deployer sent something else. Try again in a minute'
    )
  }
  await compareDone(node, plan, contracts, receipts)
  const gas = await simulate(node, plan, contracts, done)

  const money = await readMoney(node, deployer, steps)
  for (const step of gas) say(`  ${step.name.padEnd(24)}${plan.at[step.name]}  ${step.gas} gas`)
  showPlan(say, { copy, commit, settings, money, vault: plan.at.vault })
  requireMoney(money)
  if (!send) {
    say('Simulated and checked. Nothing was sent. Add --send to deploy')
    return
  }

  const typed = await confirm('Type the address of the planned vault to deploy it: ')
  if (typed.trim() !== plan.at.vault) {
    throw new Error("Refused: that isn't the address of the planned vault. Nothing was sent")
  }
  // The operator may have taken a while.
  if ((await requireNothingPending(node, deployer)) !== nonce) {
    throw new Error(
      'Refused: the deployer has sent something in the meantime. Nothing was sent now'
    )
  }
  record ??= createRecord(path, { plan, copy, commit, bundleSha256 })
  for (const step of steps) {
    // The vault comes last. Without it the others are only code that belongs to nobody.
    if (step.name === 'vault') await compareDone(node, plan, contracts, receipts)
    say(`Signing ${step.name}, ${step.nonce - start + 1} of ${plan.steps.length}`)
    const keep = (hash) => {
      record = addAttempt(path, step.name, hash)
      say('  ' + hash)
      return record.attempts[step.name]
    }
    receipts[step.name] = await sendStep(node, plan, step, {
      price: money.price,
      sign,
      keep,
      times,
    })
  }
  return finish({ node, plan, contracts, path, record, receipts, say })
}

/** Checks a finished deployment, and says which release runs and whether the network can still undo it. */
export async function checkBaseSepolia({ node, copy, settings, bundle, record, now = {}, say }) {
  checkBaseSepoliaSettings(settings)
  checkBaseSepoliaSettings({ ...settings, ...now })
  if (!isFinished(record)) {
    throw new Error('This deployment is not finished. Continue it with --send')
  }
  if (record.network !== (copy ? 'copy-of-base-sepolia' : 'base-sepolia')) {
    throw new Error('The record is for another network: ' + record.network)
  }
  const { isFinal, missing, latest } = await finality(node, record)
  const tag = hex(latest)
  const { contracts, releases, commit } = bundle
  const running = await checkRecord(node, settings, contracts, record, { now, releases, tag })
  // The code was compared with this bundle. Nothing on the chain shows the commit that the record names.
  say(`Compared with the build of commit ${commit}`)
  if (record.commit !== commit) say(`The record names another commit: ${record.commit}`)
  for (const { release, address } of running.notCompared) {
    say(
      `Not compared: release ${release} at ${address}. The vault doesn't run it, and none of its transactions is on the chain`
    )
  }
  const kind = releases?.[running.release]?.isRehearsal ? ', only for a rehearsal' : ''
  say(
    `Checked at block ${latest}: vault ${record.addresses.vault}, release ${running.release}${kind}`
  )
  say(
    isFinal
      ? 'The deployment is final'
      : `Not final yet: ${missing} blocks to go. Check again later, before anyone uses the vault`
  )
  return { ...running, isFinal }
}

// -------------------------------------------------------------------------------------------------
// Command line, also for upgrade.mjs
// -------------------------------------------------------------------------------------------------

export const OPTIONS = {
  network: { type: 'string' },
  copy: { type: 'boolean', default: false },
  'stand-in': { type: 'string' },
  settings: { type: 'string' },
  send: { type: 'boolean', default: false },
  account: { type: 'string' },
  keystore: { type: 'string' },
}

/** Asks on a terminal only, so nothing can answer in the place of a person. */
export async function confirmOnTerminal(question) {
  if (!process.stdin.isTTY) {
    throw new Error('Refused: a person has to type the address, in a terminal. Nothing was sent')
  }
  const lines = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await lines.question(question)
  } finally {
    lines.close()
  }
}

/** What both commands need, from their options. */
export async function openCommand(values) {
  if (values.network !== 'base-sepolia') {
    throw new Error('Refused: the only public network is base-sepolia')
  }
  if (!values.settings) throw new Error('Name a settings file with --settings')
  const standIn = values['stand-in']
  if (standIn && !values.copy)
    throw new Error('Refused: --stand-in is only for a copy, with --copy')
  const bytes = readFileSync(values.settings)
  const file = JSON.parse(bytes.toString('utf8'))
  const settings = checkBaseSepoliaSettings(standIn ? withStandIn(file, standIn) : file)
  const sign = values.send ? castSigner(keystoreOptions(values)) : undefined
  const bundle = readBundle()
  if (sha256(bytes) !== bundle.settingsSha256) {
    throw new Error(
      'Refused: the settings file is not the one of the commit in contracts.json. Change it in the repository, and export again'
    )
  }
  const { copy, send } = values
  const node = await openBaseSepolia(process.env[RPC_VARIABLE], copy)
  return { node, copy, send, settings, bundle, sign, confirm: confirmOnTerminal, say: console.log }
}

/** The settings named with --now, of those that an admin can change. */
export function changedSettings(list) {
  const now = Object.fromEntries(list.map((text) => text.split('=', 2)))
  const allowed = ['cap', 'maxDeposit', 'approvalsPublisher', 'approvalsEncryptionKey']
  for (const name of Object.keys(now)) {
    if (![...allowed, 'settingsAdmin', 'upgradeAdmin'].includes(name)) {
      throw new Error('No admin can change this setting: ' + name)
    }
  }
  return now
}

export async function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      ...OPTIONS,
      check: { type: 'boolean', default: false },
      record: { type: 'string' },
      now: { type: 'string', multiple: true, default: [] },
    },
  })
  if (values.send && values.check) throw new Error('Choose --send or --check')
  if (!values.check && (values.record || values.now.length)) {
    throw new Error('--record and --now are only for --check')
  }
  const command = await openCommand(values)
  if (!values.check) return void (await deployToBaseSepolia(command))
  const path = values.record ?? recordPath(here, values.copy, command.settings.version)
  const record = readRecord(path)
  if (!record) throw new Error('There is no record at ' + path)
  await checkBaseSepolia({ ...command, record, now: changedSettings(values.now) })
}

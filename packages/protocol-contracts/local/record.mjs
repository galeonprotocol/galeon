// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-068
//
// The record of a deployment to Base Sepolia. It exists before the first transaction, and has a fixed name
// for each network and version, so there is never a second one next to it.
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'

import { same } from './chain.mjs'

const FINISHED = 'finished'
const UNFINISHED = 'unfinished'

const networkOf = (copy) => (copy ? 'copy-of-base-sepolia' : 'base-sepolia')

export const recordPath = (folder, copy, version) =>
  join(folder, 'deployments', `${networkOf(copy)}-v${version}.json`)

export const isFinished = (record) => record.status === FINISHED

export const readRecord = (path) =>
  existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined

/** Writes it to the disk before returning, so a stop right after this still leaves it there. */
function write(path, record, flag) {
  const file = openSync(path, flag)
  try {
    writeSync(file, JSON.stringify(record, null, 2) + '\n')
    fsyncSync(file)
  } finally {
    closeSync(file)
  }
}

/** Replaces the record in one move, so a stop never leaves half a file. */
export function saveRecord(path, record) {
  write(path + '.new', record, 'w')
  renameSync(path + '.new', path)
}

/** The first version of the record, with the plan. It fails if one exists. `bundleSha256` is of contracts.json. */
export function createRecord(path, { plan, copy, commit, bundleSha256 }) {
  const { settings, at, steps } = plan
  const { token: _, ...rest } = settings
  const record = {
    about: 'Test money only. Not audited.',
    network: networkOf(copy),
    status: UNFINISHED,
    commit,
    bundleSha256,
    ...rest,
    firstNonce: steps[0].nonce,
    addresses: at,
    attempts: {},
  }
  mkdirSync(join(path, '..'), { recursive: true })
  write(path, record, 'wx')
  return record
}

/** Adds the hash of a signed transaction, before it is sent. A step can have more than one. */
export function addAttempt(path, name, hash) {
  const record = readRecord(path)
  record.attempts[name] = [...(record.attempts[name] ?? []), hash]
  saveRecord(path, record)
  return record
}

/** Refuses to continue a deployment with anything that differs from its start. */
export function requireSamePlan(record, { plan, copy, commit, bundleSha256 }) {
  const { token, ...rest } = plan.settings
  const planned = { network: networkOf(copy), commit, bundleSha256, ...rest }
  for (const [name, value] of Object.entries(planned)) {
    if (!same(record[name], value)) {
      throw new Error(`Refused: the deployment in the record was started with another ${name}`)
    }
  }
  for (const [name, address] of Object.entries({ ...plan.at, token })) {
    if (!same(record.addresses[name], address)) {
      throw new Error('Refused: the record has another address for ' + name)
    }
  }
}

/** The finished record: the plan is replaced by what is on the chain. */
export function finishedRecord(record, result, deploymentBlockHash) {
  const { about, network, commit } = record
  return { about, network, status: FINISHED, commit, ...result, deploymentBlockHash }
}

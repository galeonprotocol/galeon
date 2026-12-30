// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-073
//
// For the tests: a chain without a network that looks like Base Sepolia to the deployment, and a node in
// front of it whose answers a test can change. It writes only in a new folder of cache/.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { rpc, word } from './chain.mjs'
import { readBundle } from './deploy.mjs'
import { FEE_ORACLE, openBaseSepolia } from './network.mjs'
import { prepareCopy } from './rehearse.mjs'
import { deployToBaseSepolia } from './sepolia.mjs'
import { BASE_SEPOLIA, withStandIn } from './settings.mjs'
import { castSigner } from './signer.mjs'

export const root = fileURLToPath(new URL('..', import.meta.url))
/** Short waits, so that a refusal doesn't take minutes. */
export const FAST = { tries: 3, pause: 10 }
export const TIMES = { receipt: 200, look: 10, looks: 6 }
/** The address that an operator has to type. */
const PLANNED = /^(?:Planned vault|New code, release \d+): (0x\w{40})$/gm

const listen = (server) =>
  new Promise((done) => server.listen(0, '127.0.0.1', () => done(server.address().port)))

async function freePort() {
  const server = createServer()
  const port = await listen(server)
  await new Promise((done) => server.close(done))
  return port
}

/** Starts anvil on a free port. It stops waiting as soon as the process ends. */
export async function startAnvil(...more) {
  const port = await freePort()
  const url = 'http://127.0.0.1:' + port
  const args = ['--port', String(port), '--chain-id', '84532', ...more]
  const anvil = spawn('anvil', args, { stdio: 'ignore' })
  for (let i = 0; i < 150 && anvil.exitCode === null; i++) {
    try {
      await rpc(url, 'eth_chainId')
      return { url, stop: () => anvil.kill() }
    } catch {
      await new Promise((next) => setTimeout(next, 100))
    }
  }
  anvil.kill()
  throw new Error('anvil did not start')
}

/** The code of a contract that gives this number to every call. */
export const answerWith = (number) => '0x7f' + word(number) + '5f5260205ff3'

/** Puts the test USDC at the real address, and a contract that always answers one fee for the oracle. */
export async function addBaseContracts(url, contracts) {
  await rpc(url, 'anvil_setCode', BASE_SEPOLIA.usdc, contracts.testUsdc.runtimeCode)
  await rpc(url, 'anvil_setCode', FEE_ORACLE, answerWith(10n ** 10n))
}

/** A bundle whose commit is only a name, because the tests also run before anything is committed. */
export function exportBundle(work, name = 'bundle') {
  const folder = join(work, name)
  const script = join(root, 'scripts/export-bundle.mjs')
  const args = [script, folder, '--build', join(work, 'build'), '--allow-changes']
  execFileSync('node', args, { stdio: 'pipe' })
  const file = join(folder, 'contracts.json')
  const bundle = { ...JSON.parse(readFileSync(file, 'utf8')), commit: 'c0'.repeat(20) }
  writeFileSync(file, JSON.stringify(bundle, null, 2) + '\n')
  return folder
}

export function newWork() {
  mkdirSync(join(root, 'cache'), { recursive: true })
  const work = mkdtempSync(join(root, 'cache/local-test-'))
  return { work, remove: () => rmSync(work, { recursive: true, force: true }) }
}

/** One chain and one bundle for a test file, with a new deployer and a new folder for each deployment. */
export async function startCopy() {
  const { work, remove } = newWork()
  let anvil
  const stop = () => {
    anvil?.stop()
    remove()
  }
  try {
    const bundleFolder = exportBundle(work)
    const bundle = readBundle(bundleFolder)
    anvil = await startAnvil('--network', 'base')
    const { url } = anvil
    await addBaseContracts(url, bundle.contracts)
    const base = JSON.parse(readFileSync(join(root, 'local/settings.base-sepolia.json'), 'utf8'))

    /**
     * Everything a deployment needs. `text` has what it said, and `run` starts it. The deployer is both admins, as
     * in the committed settings, or with `hasSafe` a contract is.
     */
    const newDeployment = async ({ hasSafe = false } = {}) => {
      const key = '0x' + randomBytes(32).toString('hex')
      const args = ['wallet', 'address', '--private-key', key]
      const deployer = execFileSync('cast', args, { encoding: 'utf8' }).trim()
      const safe = await prepareCopy(url, deployer)
      const text = []
      const options = {
        node: await openBaseSepolia(url, true, FAST),
        ...{ copy: true, send: true, bundle, times: TIMES },
        settings: {
          ...withStandIn(base, deployer),
          ...(hasSafe && { settingsAdmin: safe, upgradeAdmin: safe }),
        },
        folder: mkdtempSync(join(work, 'records-')),
        sign: castSigner(['--private-key', key]),
        confirm: async () => [...text.join('\n').matchAll(PLANNED)].at(-1)[1],
        say: (line) => text.push(line),
      }
      const run = (changes = {}) => deployToBaseSepolia({ ...options, ...changes })
      return { options, text, run, deployer, safe }
    }
    const count = async (account) =>
      Number(await rpc(url, 'eth_getTransactionCount', account, 'latest'))
    return { url, work, bundle, bundleFolder, newDeployment, count, stop }
  } catch (error) {
    stop()
    throw error
  }
}

/**
 * A node in front of `target`. `change(call, forward)` returns the answer, usually after `forward()`, or throws
 * an error that the node then answers.
 */
export async function startProxy(target, change) {
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => (body += part))
    request.on('end', async () => {
      const { method, params } = JSON.parse(body)
      const answer = { jsonrpc: '2.0', id: 1 }
      try {
        const forward = () => rpc(target, method, ...params)
        answer.result = await change({ method, params }, forward)
      } catch (error) {
        if (error.drop) return response.destroy()
        answer.error = { code: -32000, message: error.message }
      }
      response.end(JSON.stringify(answer))
    })
  })
  const port = await listen(server)
  const url = 'http://127.0.0.1:' + port
  const stop = () => {
    server.close()
    server.closeAllConnections()
  }
  return { url, stop, open: () => openBaseSepolia(url, true, FAST) }
}

/** Thrown inside `change`: the connection ends without an answer. */
export const drop = () => Object.assign(new Error('dropped'), { drop: true })

// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-044
//
// Starts and stops a local chain with the vault on it. Test assets only.
//
//   node local.mjs up             a copy of Base Sepolia, with its real USDC. Reads a public RPC
//   node local.mjs up --plain     an empty chain with the same chain ID and the test USDC. No network
//   node local.mjs fund <address> <amount>    sets the USDC balance of an address, such as 250.5
//   node local.mjs check          compares the code and the settings with the record again
//   node local.mjs stop
//
//   --port 8545, --fork-url https://sepolia.base.org, --block <number to copy from>
//
// The files of a running chain are in run/, next to this one: the record of the deployment, the log and
// the process. `stop` removes the record, because the chain it describes is gone.
import { execFileSync, spawn } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { isLocal, requireLocalAnvil, rpc } from './chain.mjs'
import { checkRecord, checkSettings, deploy, readBundle, readContracts } from './deploy.mjs'

const file = (name) => fileURLToPath(new URL(name, import.meta.url))
const RECORD = file('run/deployment.json')
const PROCESS = file('run/process.json')
const LOG = file('run/anvil.log')
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

function settingsOf(plain) {
  const path = file(plain ? 'settings.plain.json' : 'settings.fork.json')
  if (!existsSync(path)) {
    throw new Error('No settings for a copy: export with --usdc, or start with --plain')
  }
  return checkSettings(readJson(path))
}

const pause = (time) => new Promise((done) => setTimeout(done, time))

/** Whether the recorded process is still the anvil that `up` started, and not a later one. */
function isRunning({ pid, port }) {
  try {
    const command = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' })
    return /\banvil\b/.test(command) && command.includes(`--port ${port} `)
  } catch {
    return false
  }
}

async function answers(url) {
  try {
    await rpc(url, 'eth_chainId')
    return true
  } catch {
    return false
  }
}

function anvilArguments(values) {
  // The space after the port matters: isRunning looks for it, so another option always follows.
  const args = ['--port', values.port, '--host', '127.0.0.1', '--network', 'base']
  args.push('--chain-id', '84532')
  if (values.plain) return args
  args.push('--fork-url', values['fork-url'])
  if (values.block) args.push('--fork-block-number', values.block)
  return args
}

async function start(values) {
  settingsOf(values.plain) // before anything starts
  const url = 'http://127.0.0.1:' + values.port
  if (existsSync(PROCESS) && isRunning(readJson(PROCESS))) {
    throw new Error('It is already running. Stop it first with: node local.mjs stop')
  }
  if (await answers(url)) throw new Error('Something else already answers at ' + url)
  mkdirSync(file('run'), { recursive: true })
  const log = openSync(LOG, 'w')
  const child = spawn('anvil', anvilArguments(values), {
    detached: true,
    stdio: ['ignore', log, log],
  })
  closeSync(log)
  let failure
  child.once('error', (error) => (failure = error.message))
  child.once('exit', (code) => (failure = 'anvil ended with code ' + code))
  await pause(50)
  const found = { pid: child.pid, port: values.port, plain: values.plain }
  if (child.pid) writeFileSync(PROCESS, JSON.stringify(found, null, 2) + '\n')
  for (let i = 0; i < 300 && !failure; i++) {
    if (await answers(url)) {
      child.removeAllListeners('exit')
      child.unref()
      return url
    }
    await pause(200)
  }
  throw new Error(`${failure ?? 'anvil did not answer in a minute'}. See run/anvil.log`)
}

/** Sets a balance with a function of anvil, so it works the same for the real USDC and the test one. */
async function fund(url, token, address, amount) {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(amount ?? '')
  if (!/^0x[0-9a-fA-F]{40}$/.test(address ?? '') || !match) {
    throw new Error('Use: node local.mjs fund <address> <amount>, with at most six decimals')
  }
  await requireLocalAnvil(url)
  const units = BigInt(match[1] + (match[2] ?? '').padEnd(6, '0'))
  await rpc(url, 'anvil_dealERC20', address, token, '0x' + units.toString(16))
}

async function up(values) {
  const url = await start(values)
  try {
    const node = await requireLocalAnvil(url)
    const accounts = await rpc(url, 'eth_accounts')
    // Everyone knows the keys of these accounts. On public chains someone has given them code that acts
    // in their name, and the copy has it too.
    for (const account of accounts) await rpc(url, 'anvil_setCode', account, '0x')
    const settings = settingsOf(values.plain)
    const { contracts, commit } = readBundle()
    const record = await deploy(url, settings, contracts, commit)
    for (const account of accounts) await fund(url, record.addresses.token, account, '1000')
    writeFileSync(RECORD, JSON.stringify(record, null, 2) + '\n')
    console.log(`Running at ${url}, chain ${settings.chainId}, hard fork ${node.hardFork}`)
    console.log('Token:', record.addresses.token, record.tokenIsTest ? '(test)' : '(real, copied)')
    console.log('Vault:', record.addresses.vault, 'from block', record.deploymentBlock)
    console.log('Its code, release', record.release + ':', record.addresses.vaultCode)
    console.log('Each of the ten test accounts has 1,000 USDC. Record: run/deployment.json')
  } catch (error) {
    await stop()
    throw error
  }
}

async function stop() {
  if (!existsSync(PROCESS)) return console.log('Nothing to stop')
  const found = readJson(PROCESS)
  if (isRunning(found)) {
    process.kill(found.pid)
    for (let i = 0; i < 100 && isRunning(found); i++) await pause(100)
    if (isRunning(found)) throw new Error('It did not stop. Process: ' + found.pid)
  }
  rmSync(PROCESS)
  rmSync(RECORD, { force: true })
  console.log('Stopped')
}

function running() {
  if (!existsSync(PROCESS) || !existsSync(RECORD)) {
    throw new Error('Nothing is running. Start it with: node local.mjs up')
  }
  const { port, plain } = readJson(PROCESS)
  return { url: 'http://127.0.0.1:' + port, plain, record: readJson(RECORD) }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      plain: { type: 'boolean', default: false },
      port: { type: 'string', default: '8545' },
      'fork-url': { type: 'string', default: 'https://sepolia.base.org' },
      block: { type: 'string' },
    },
  })
  const [command, ...rest] = positionals
  if (!/^\d{1,5}$/.test(values.port)) throw new Error('Wrong port')
  if (command === 'up') return up(values)
  if (command === 'stop') return stop()
  if (command === 'fund') {
    const { url, record } = running()
    await fund(url, record.addresses.token, ...rest)
    return console.log('Balance of', rest[0], 'is now', rest[1], 'USDC')
  }
  if (command === 'check') {
    const { url, plain, record } = running()
    if (!isLocal(url)) throw new Error('Not a local chain')
    await checkRecord(url, settingsOf(plain), readContracts(), record)
    return console.log(
      'Checked: the code of every contract, every setting and admin, and the token'
    )
  }
  throw new Error('Use up, fund, check or stop')
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})

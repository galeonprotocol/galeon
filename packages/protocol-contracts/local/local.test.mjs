// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-046
//
// Starts, uses and stops a chain with the commands of the bundle, from the bundle's own folder. No network.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { rpc } from './chain.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const USDC = '0x' + '12'.repeat(20) // only its place in the settings is tested
const PORT = '18646'
const URL_ = 'http://127.0.0.1:' + PORT
let work, folder

const run = (cwd, ...args) =>
  execFileSync('node', ['local.mjs', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' })

before(() => {
  mkdirSync(join(root, 'cache'), { recursive: true })
  work = mkdtempSync(join(root, 'cache/local-test-'))
  folder = join(work, 'bundle')
  const script = join(root, 'scripts/export-bundle.mjs')
  const options = ['--build', join(work, 'build'), '--usdc', USDC, '--allow-changes']
  execFileSync('node', [script, folder, ...options])
})

after(() => {
  if (work) rmSync(work, { recursive: true, force: true })
})

test('one command starts a chain, and stop ends it', async () => {
  const second = join(work, 'second')
  cpSync(folder, second, { recursive: true })
  assert.throws(() => run(folder, 'fund', ACCOUNT, '1'), /Nothing is running/)
  run(folder, 'up', '--plain', '--port', PORT)
  try {
    assert.throws(() => run(folder, 'up', '--plain', '--port', '18647'), /already running/)
    assert.throws(() => run(second, 'up', '--plain', '--port', PORT), /already answers/)
    const { addresses } = JSON.parse(readFileSync(join(folder, 'run/deployment.json'), 'utf8'))
    const data = '0x70a08231' + ACCOUNT.slice(2).padStart(64, '0')
    const balance = async () =>
      BigInt(await rpc(URL_, 'eth_call', { to: addresses.token, data }, 'latest'))
    assert.equal(await balance(), 1000_000000n)
    run(folder, 'fund', ACCOUNT, '250.5')
    assert.equal(await balance(), 250_500000n)
    assert.throws(() => run(folder, 'fund', ACCOUNT, '1.1234567'), /six decimals/)
    assert.match(run(folder, 'check'), /Checked/)
  } finally {
    assert.match(run(folder, 'stop'), /Stopped/)
  }
  await assert.rejects(rpc(URL_, 'eth_chainId'))
  assert.equal(existsSync(join(folder, 'run/deployment.json')), false)
  assert.match(run(folder, 'stop'), /Nothing to stop/)
})

test('the settings of the copy differ only in the token', () => {
  const read = (name) => JSON.parse(readFileSync(join(folder, name), 'utf8'))
  assert.deepEqual(read('settings.fork.json'), { ...read('settings.plain.json'), token: USDC })
})

test('stop leaves a process alone that is not the recorded anvil', () => {
  mkdirSync(join(folder, 'run'), { recursive: true })
  const other = JSON.stringify({ pid: process.pid, port: PORT, plain: true })
  writeFileSync(join(folder, 'run/process.json'), other)
  assert.match(run(folder, 'stop'), /Stopped/)
})

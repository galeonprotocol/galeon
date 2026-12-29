// SPDX-License-Identifier: GPL-3.0-or-later
// Runs the built server as its own process, because a signal can't be tried on the test itself.
import { execFile, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { EXAMPLE_ABI, TARGET, join } from './helpers'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = 'node_modules/.cache/relay-shutdown-test'

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })

it('finishes the open requests after SIGTERM and then stops', async () => {
  await promisify(execFile)('node_modules/.bin/tsup', ['src/node.ts', '--out-dir', out], {
    cwd: root,
  })
  // A node that holds its first answer until the test lets go.
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  let reached = () => {}
  const asked = new Promise<void>((resolve) => (reached = resolve))
  const node = createServer((request, response) => {
    request.resume()
    reached()
    void released.then(() => {
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: '' } }))
    })
  })
  await new Promise<void>((resolve) => node.listen(0, '127.0.0.1', resolve))
  const rule = { name: 'join', once: { key: ['name'] }, callsPerMinute: 5, ethPerDay: '0.01' }
  const port = await freePort()
  const child = spawn(process.execPath, [`${out}/node.js`], {
    cwd: root,
    env: {
      PORT: String(port),
      RELAY_CHAIN_ID: '31337',
      RELAY_RPC_URL: `http://127.0.0.1:${(node.address() as AddressInfo).port}`,
      RELAY_VAULT_ADDRESS: TARGET,
      RELAY_VAULT_ABI: JSON.stringify(EXAMPLE_ABI),
      RELAY_FUNCTIONS: JSON.stringify([{ ...rule, quotesPerDay: 5, callsPerDay: 5 }]),
      RELAY_ORIGINS: 'https://app.example',
      RELAY_PRIVATE_KEY: `0x${'12'.repeat(32)}`,
      RELAY_SENDER: 'funded',
      RELAY_STORE: 'memory',
      RELAY_MAX_GAS: '1000000',
      RELAY_ETH_PER_DAY: '0.01',
      RELAY_REQUESTS_PER_MINUTE: '60',
      RELAY_LOOKUPS_PER_DAY: '10',
      RELAY_MAX_DATA_BYTES: '1000',
      RELAY_WAIT_SECONDS: '0',
    },
  })
  try {
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
    await new Promise<void>((resolve) => child.stdout.on('data', () => resolve()))
    const url = `http://127.0.0.1:${port}/`
    const headers = { origin: 'https://app.example', 'content-type': 'application/json' }
    const body = JSON.stringify({ to: TARGET, data: join(1) })
    const open = fetch(url, { method: 'POST', headers, body })
    await asked
    child.kill('SIGTERM')
    await expect
      .poll(() =>
        fetch(url).then(
          () => 'open',
          () => 'closed'
        )
      )
      .toBe('closed')
    expect(child.exitCode).toBeNull()
    release()
    const response = await open
    expect(await response.json()).toEqual({ error: 'unavailable' })
    expect(await exited).toBe(0)
  } finally {
    child.kill('SIGKILL')
    node.closeAllConnections()
    node.close()
  }
}, 20_000)

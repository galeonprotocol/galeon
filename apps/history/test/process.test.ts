// SPDX-License-Identifier: GPL-3.0-or-later
// The service as it is run: its own process, a node over HTTP, and nothing gentle about how it ends.
import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PIECE_EVENTS, parseHistoryHead, readHistory } from '@galeon/wallet-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { IDENTITY, START, TestChain, generated } from './chain.js'
import { all, temporary } from './helpers.js'

let chain: TestChain
let node: Server
beforeAll(async () => {
  chain = new TestChain().grow(await generated(40, PIECE_EVENTS + 50)).settle(START + 210)
  node = createServer(async (incoming, outgoing) => {
    let body = ''
    for await (const part of incoming) body += part
    const { id, method, params } = JSON.parse(body)
    outgoing.end(JSON.stringify({ id, result: await chain.transport(method, params) }))
  }).listen(0, '127.0.0.1')
  await once(node, 'listening')
})
afterAll(() => void node.close())

function run(env: Record<string, string>): { child: ChildProcess; said: () => string } {
  let said = ''
  const args = ['--import', 'tsx', 'src/node.ts']
  const cwd = new URL('..', import.meta.url)
  const child = spawn(process.execPath, args, { cwd, env: { PATH: process.env.PATH, ...env } })
  child.stdout.on('data', (x) => (said += x))
  child.stderr.on('data', (x) => (said += x))
  return { child, said: () => said }
}
const until = async (done: () => boolean) => {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 20))
}

it('is killed, comes back with what it had, and stops when it is told to', async () => {
  const env = {
    HISTORY_CHAIN_ID: '31337',
    HISTORY_RPC_URL: `http://127.0.0.1:${(node.address() as AddressInfo).port}/a-key`,
    HISTORY_VAULT_ADDRESS: '0x' + IDENTITY.vault.toString(16).padStart(40, '0'),
    HISTORY_FOLDER: await temporary(),
    ...{ HISTORY_LOG_RANGE: '50', HISTORY_BLOCKS_BEHIND: '0', HISTORY_POLL_SECONDS: '1' },
    PORT: '0',
  }
  const read = async (said: string) => {
    const port = /port (\d+)/.exec(said)![1]
    const root = `http://127.0.0.1:${port}/v1/31337/${env.HISTORY_VAULT_ADDRESS}/`
    const text = await (await fetch(root + 'head.json')).text()
    const head = parseHistoryHead(text, IDENTITY, START)
    const get = async (name: string) => (await fetch(root + name)).body!
    return all(readHistory(IDENTITY, head, get, chain.vaultAt(head.block.hash)))
  }
  const first = run(env)
  await until(() => first.said().includes('serving'))
  expect(await read(first.said())).toEqual(chain.events)
  first.child.kill('SIGKILL')
  await once(first.child, 'exit')
  // Without the node it still has its files.
  const { transport } = chain
  Object.assign(chain, { transport: () => Promise.reject(new Error()) })
  node.removeAllListeners('request').on('request', (_in, out) => out.writeHead(500).end())
  const second = run(env)
  await until(() => second.said().includes('no answer from the node'))
  expect(await read(second.said())).toEqual(chain.events)
  Object.assign(chain, { transport })
  second.child.kill('SIGTERM')
  const [code] = await once(second.child, 'exit')
  expect(code).toBe(0)
  expect(first.said() + second.said()).not.toMatch(/a-key|0x/)
})

it('says which setting is missing, and ends', async () => {
  const { child, said } = run({})
  const [code] = await once(child, 'exit')
  expect(code).toBe(1)
  expect(said()).toBe('history: HISTORY_CHAIN_ID is missing\n')
})

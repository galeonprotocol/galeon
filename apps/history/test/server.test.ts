// SPDX-License-Identifier: GPL-3.0-or-later
import { once } from 'node:events'
import { rm } from 'node:fs/promises'
import { type AddressInfo, connect } from 'node:net'
import {
  PIECE_EVENTS,
  type WalletEvent,
  parseHistoryHead,
  pieceName,
  readCompact,
  readHistory,
  tailName,
} from '@galeon/wallet-core'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { createHistoryServer } from '../src/server.js'
import { IDENTITY, START, TestChain, generated } from './chain.js'
import { all, headOf, serviceOver, temporary } from './helpers.js'

let events: WalletEvent[]
beforeAll(async () => {
  events = await generated(40, PIECE_EVENTS + 50)
})
let stopping: (() => Promise<void>) | undefined
afterEach(() => stopping?.())

async function online() {
  const chain = new TestChain().grow(events).settle(START + 210)
  const running = await serviceOver(chain, await temporary())
  const { server, stop } = createHistoryServer(running.service, 31337, IDENTITY.vault)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  stopping = () => stop(100)
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const root = `${origin}/v1/31337/0x${IDENTITY.vault.toString(16).padStart(40, '0')}/`
  return { ...running, chain, origin, root, stop }
}

it('gives a wallet the same events as the chain, and the compact list', async () => {
  const { service, chain, root } = await online()
  await service.poll()
  const head = parseHistoryHead(await (await fetch(root + 'head.json')).text(), IDENTITY, START)
  expect(head.full).toHaveLength(1)
  const get = async (name: string) => (await fetch(root + name)).body!
  const read = await all(readHistory(IDENTITY, head, get, chain.vaultAt(head.block.hash)))
  expect(read).toEqual(await chain.direct())
  const outputs = await all(readCompact(IDENTITY, head, get))
  const made = chain.events.flatMap((e) => ('outputs' in e ? e.outputs : []))
  expect(outputs.map((o) => [o.leaf, o.commitment])).toEqual(made.map((o) => [o.leaf, o.cm]))
})

it('lets any page read and caches what never changes, without cookies', async () => {
  const { service, chain, root, origin } = await online()
  const early = await fetch(root + 'head.json')
  expect([early.status, early.headers.get('cache-control')]).toEqual([503, 'no-store'])
  expect((await fetch(origin + '/health')).status).toBe(503)
  await service.poll()
  const { full, compact, tail } = headOf(service, chain)
  const forGood = 'public, max-age=31536000, immutable'
  const expected = {
    'head.json': 'public, max-age=10',
    [pieceName(full[0])]: forGood,
    [pieceName(compact[0])]: forGood,
    [tailName(tail!)]: 'public, max-age=600',
  }
  for (const [name, cache] of Object.entries(expected)) {
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(root + name, { method })
      const body = await response.arrayBuffer()
      const length = Number(response.headers.get('content-length'))
      expect(response.status).toBe(200)
      expect(length).toBeGreaterThan(100)
      expect(body.byteLength).toBe(method === 'GET' ? length : 0)
      expect(Object.fromEntries(response.headers)).toMatchObject({
        'cache-control': cache,
        'access-control-allow-origin': '*',
        'cross-origin-resource-policy': 'cross-origin',
        'x-content-type-options': 'nosniff',
      })
      expect(response.headers.has('set-cookie')).toBe(false)
      expect(response.headers.has('access-control-allow-credentials')).toBe(false)
    }
  }
  const health = await fetch(origin + '/health')
  expect(health.status).toBe(200)
  expect(await health.json()).toMatchObject({ ok: true, blocksBehind: 0 })
  const asked = await fetch(root + 'head.json', { method: 'OPTIONS' })
  expect([asked.status, asked.headers.get('access-control-allow-methods')]).toEqual([
    204,
    'GET, HEAD',
  ])
})

it('has nothing else, and takes no question', async () => {
  const { service, root, origin } = await online()
  await service.poll()
  const other = root.replace('0x0', '0x1')
  const missing = [
    ...['', 'state.json', 'head.json?owner=1', '..%2fstate.json', `${'0'.repeat(64)}.bin`],
  ].map((x) => root + x)
  for (const url of [...missing, origin, `${origin}/v1/1/`, other + 'head.json']) {
    const response = await fetch(url)
    expect([url, response.status]).toEqual([url, 404])
    expect(await response.json()).toEqual({ error: 'not_found' })
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const response = await fetch(root + 'head.json', { method, body: 'x'.repeat(1_000) })
    expect([response.status, response.headers.get('allow')]).toEqual([405, 'GET, HEAD, OPTIONS'])
  }
})

it('says nothing about a request in its log', async () => {
  const written = [
    vi.spyOn(console, 'log'),
    vi.spyOn(console, 'error'),
    vi.spyOn(process.stdout, 'write'),
    vi.spyOn(process.stderr, 'write'),
  ]
  const { service, lines, root } = await online()
  await service.poll()
  lines.length = 0
  await fetch(root + 'head.json', { headers: { 'x-forwarded-for': '203.0.113.9' } })
  await fetch(root + 'nothing')
  expect(lines).toEqual([])
  for (const spy of written) {
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  }
})

it('answers when a file can’t be read, and lives on when a client leaves', async () => {
  const { service, chain, root, origin } = await online()
  await service.poll()
  const name = pieceName(headOf(service, chain).full[0])
  const socket = connect(Number(new URL(origin).port), '127.0.0.1')
  await once(socket, 'connect')
  socket.write(`GET ${new URL(root + name).pathname} HTTP/1.1\r\nHost: x\r\n\r\n`)
  await once(socket, 'readable')
  socket.destroy()
  await rm(service.disk.path(name))
  const response = await fetch(root + name)
  expect(response.status).toBe(503)
  expect(response.headers.get('content-length')).toBe(String('{"error":"unavailable"}'.length))
  expect(await response.json()).toEqual({ error: 'unavailable' })
  expect((await fetch(root + 'head.json')).status).toBe(200)
})

it('stops, also with a client that never ends its request', async () => {
  const { origin, stop } = await online()
  stopping = undefined
  const socket = connect(Number(new URL(origin).port), '127.0.0.1')
  await once(socket, 'connect')
  socket.on('error', () => {})
  socket.write('GET / HTTP/1.1\r\n')
  await stop(50)
  await expect(fetch(origin)).rejects.toThrow()
})

// SPDX-License-Identifier: GPL-3.0-or-later
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MemoryStore, RedisStore, type Store } from '../src/store'

const TOKEN = 'token'
let answer: ((command: string[]) => unknown) | undefined

/** The few Redis commands that the relay uses, over the REST format. */
const memory = new MemoryStore()
async function redis([name, key = '', value = '', ...rest]: string[]) {
  if (name === 'GET') return memory.get(key)
  if (name === 'DEL') return memory.delete(key).then(() => 1)
  // As in Redis, adding gives a new key no lifetime, so the store must have set one before.
  if (name === 'INCRBY') {
    if ((await memory.get(key)) === null) throw new Error('no lifetime')
    return memory.add(key, Number(value), 1_000)
  }
  if (name === 'EVAL') return memory.deleteIf(rest[0]!, rest[1]!).then(() => 1)
  if (name === 'SET' && rest[0] === 'EX')
    return (await memory.set(key, value, Number(rest[1]), rest[2] === 'NX')) ? 'OK' : null
  throw new Error(`unexpected ${name}`)
}

const server = createServer((request, response) => {
  void (async () => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const command = (JSON.parse(Buffer.concat(chunks).toString()) as unknown[]).map(String)
    const allowed = request.headers.authorization === `Bearer ${TOKEN}`
    response.statusCode = allowed ? 200 : 401
    const result = allowed && (answer ? answer(command) : await redis(command))
    response.end(JSON.stringify(allowed ? { result } : { error: 'WRONGPASS' }))
  })()
})
let url = ''
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})

describe.each<[string, () => Store]>([
  ['memory', () => new MemoryStore()],
  ['redis', () => new RedisStore(url, TOKEN)],
])('the %s store', (_name, create) => {
  it('keeps, replaces and deletes values', async () => {
    const store = create()
    expect(await store.get('a')).toBeNull()
    expect(await store.set('a', '1', 60)).toBe(true)
    expect(await store.set('a', '2', 60, true)).toBe(false)
    expect(await store.get('a')).toBe('1')
    expect(await store.set('a', '3', 60)).toBe(true)
    await store.delete('a')
    expect(await store.set('a', '4', 60, true)).toBe(true)
  })

  it('deletes a value only if it is still the same', async () => {
    const store = create()
    await store.set('owned', 'me', 60)
    await store.deleteIf('owned', 'you')
    expect(await store.get('owned')).toBe('me')
    await store.deleteIf('owned', 'me')
    expect(await store.get('owned')).toBeNull()
  })

  it('adds up and down', async () => {
    const store = create()
    const totals = await Promise.all([5, 6, 7].map((n) => store.add('sum', n, 60)))
    expect(Math.max(...totals)).toBe(18)
    expect(await store.add('sum', -8, 60)).toBe(10)
  })
})

it('forgets values in memory when their time is up', async () => {
  let now = 0
  const store = new MemoryStore(() => now)
  await store.set('a', '1', 1)
  await store.add('b', 5, 1)
  now = 1_001
  expect(await store.get('a')).toBeNull()
  expect(await store.add('b', 1, 1)).toBe(1)
})

it('is unavailable when Redis refuses, is down or answers nonsense', async () => {
  const unavailable = { code: 'unavailable', source: 'store' }
  await expect(new RedisStore(url, 'wrong').get('a')).rejects.toMatchObject(unavailable)
  await expect(new RedisStore('http://127.0.0.1:9', TOKEN).get('a')).rejects.toMatchObject(
    unavailable
  )
  answer = () => 'text'
  await expect(new RedisStore(url, TOKEN).add('a', 1, 60)).rejects.toMatchObject(unavailable)
  answer = undefined
})

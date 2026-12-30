// SPDX-License-Identifier: GPL-3.0-or-later
import { type AddressInfo, connect } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { ClientLimits } from '../src/clients'
import { RelayError } from '../src/errors'
import { createHandler } from '../src/handler'
import { createNodeServer } from '../src/node-server'
import { TARGET, setup, ticket } from './helpers'

const ORIGIN = 'https://app.example'

function handlerFor(
  relay: Partial<ReturnType<typeof setup>['relay']> = setup().relay,
  clients?: ClientLimits
) {
  const lines: string[] = []
  const handler = createHandler({
    relay: async () => relay as ReturnType<typeof setup>['relay'],
    origins: [ORIGIN],
    vault: TARGET,
    maxDataBytes: 1_000,
    clients,
    log: (line) => lines.push(line),
  })
  return { handler, lines }
}

const request = (body: unknown, init: RequestInit = {}, path = '/') =>
  new Request(`https://relay.example${path}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  })

const call = { to: TARGET, data: ticket(1n) }

describe('the handler', () => {
  it('sends a call and finds it by its hash', async () => {
    const { handler, lines } = handlerFor()
    const response = await handler(request(call))
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const result = await response.json()
    expect(result).toMatchObject({ status: 'done' })
    const status = await handler(request({ id: result.id }, {}, '/status'))
    expect(await status.json()).toEqual(result)
    expect(lines).toEqual([])
  })

  it('answers 202 while a call is pending', async () => {
    const { relay, sender } = setup()
    sender.mines = false
    expect((await handlerFor(relay).handler(request(call))).status).toBe(202)
  })

  it('answers the check that browsers make first', async () => {
    const { handler } = handlerFor()
    const options = { method: 'OPTIONS', body: null, headers: { origin: ORIGIN } }
    const response = await handler(request('', options))
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-headers')).toBe('content-type')
  })

  it.each(['https://evil.example', 'null', 'https://app.example.evil.example', ''])(
    'refuses the origin "%s"',
    async (origin) => {
      const { handler } = handlerFor({})
      const headers = { origin, 'content-type': 'application/json' }
      const response = await handler(request(call, { headers }))
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: 'origin_not_allowed' })
      expect(response.headers.get('access-control-allow-origin')).toBeNull()
    }
  )

  const elsewhere = `0x${'ee'.repeat(20)}`
  it.each([
    ['another target', { ...call, to: elsewhere }, 'call_not_allowed'],
    ['a function off the list', { ...call, data: '0xdeadbeef' }, 'call_not_allowed'],
    ['a value', { ...call, value: '0x1' }, 'bad_request'],
    ['no target', { data: call.data }, 'bad_request'],
    ['a short target', { ...call, to: '0x12' }, 'bad_request'],
    ['a field that is not text', { ...call, data: 1 }, 'bad_request'],
    ['half a byte', { ...call, data: '0x123' }, 'bad_request'],
    ['a list', [], 'bad_request'],
    ['null', 'null', 'bad_request'],
    ['broken JSON', '{', 'bad_request'],
    ['a long body', { ...call, data: `0x${'00'.repeat(2_000)}` }, 'too_large'],
  ])('refuses %s', async (_name, body, error) => {
    const { relay, sender } = setup()
    const response = await handlerFor(relay).handler(request(body))
    expect(await response.json()).toEqual({ error })
    expect(sender.signed).toBe(0)
  })

  it('keeps one busy client from using up what everyone shares', async () => {
    const { relay } = setup({ requestsPerMinute: 6 })
    const limit = { header: 'x-real-ip', requestsPerMinute: 3 }
    const { handler, lines } = handlerFor(relay, new ClientLimits(limit, () => 0))
    const ask = async (address: string, path: string, body: object) => {
      const headers = { origin: ORIGIN, 'content-type': 'application/json', 'x-real-ip': address }
      return (await (await handler(request(body, { headers }, path))).json()) as object
    }
    const unknown = { id: `0x${'11'.repeat(32)}` }
    for (const [path, body] of [
      ['/', { ...call, data: '0xdeadbeef' }],
      ['/', call],
      ['/status', unknown],
    ] as const)
      for (let i = 0; i < 20; i++) await ask('192.0.2.1', path, body)
    expect(await ask('192.0.2.1', '/', call)).toEqual({ error: 'busy' })
    expect(await ask('192.0.2.2', '/', call)).toMatchObject({ status: 'done' })
    expect(await ask('192.0.2.2', '/status', unknown)).toEqual({ error: 'not_found' })
    expect(lines).toEqual([])
  })

  // The README promises this for these codes, and apps start a new payment because of them.
  it.each(['bad_request', 'too_large', 'call_not_allowed', 'origin_not_allowed'])(
    'answers %s before anything can be sent',
    async (code) => {
      let reached = false
      const { relay, limits, store, sender } = setup()
      const handler = createHandler({
        relay: async () => relay,
        origins: [ORIGIN],
        vault: TARGET,
        maxDataBytes: 1_000,
      })
      limits.request = async () => void (reached = true)
      store.get = async () => ((reached = true), null)
      const headers = { origin: 'https://evil.example', 'content-type': 'application/json' }
      const requests: Record<string, Request[]> = {
        bad_request: [
          request('{'),
          request({ data: call.data }),
          request({ ...call, data: '0x1' }),
        ],
        too_large: [
          request({ ...call, data: `0x${'00'.repeat(2_000)}` }),
          request({ ...call, data: `0x${'00'.repeat(1_001)}` }),
        ],
        call_not_allowed: [
          request({ ...call, to: `0x${'ee'.repeat(20)}` }),
          request({ ...call, data: '0xdeadbeef' }),
          request({ ...call, data: `${call.data}00` }),
        ],
        origin_not_allowed: [request(call, { headers })],
      }
      for (const r of requests[code]!)
        expect(await (await handler(r)).json()).toEqual({ error: code })
      expect(reached).toBe(false)
      expect(sender.signed).toBe(0)
    }
  )

  it('refuses other paths, methods, types and hashes', async () => {
    const { handler } = handlerFor()
    const code = async (r: Request) => (await (await handler(r)).json()).error
    expect(await code(request(call, {}, '/other'))).toBe('not_found')
    expect(await code(request(null, { method: 'GET', body: null }))).toBe('method_not_allowed')
    const headers = { origin: ORIGIN, 'content-type': 'text/plain' }
    expect(await code(request(call, { headers }))).toBe('bad_request')
    expect(await code(request({ id: '0x12' }, {}, '/status'))).toBe('bad_request')
  })

  it('logs a fixed code and nothing from the request or the error', async () => {
    const secret = `boom ${call.data} https://api.example?apikey=secret`
    for (const [error, line] of [
      [new Error(secret), 'relay: internal'],
      [new RelayError('unavailable', 'store'), 'relay: unavailable (store)'],
    ] as const) {
      const { handler, lines } = handlerFor({
        send: async () => {
          throw error
        },
      })
      const body = JSON.stringify(await (await handler(request(call))).json())
      expect(body).toBe(JSON.stringify({ error: line.match(/: (\w+)/)![1] }))
      expect(lines).toEqual([line])
    }
  })
})

describe('the Node server', () => {
  let close = () => {}
  afterEach(() => close())
  async function listen(...args: Parameters<typeof createNodeServer>) {
    const { server } = createNodeServer(...args)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    close = () => {
      server.closeAllConnections()
      server.close()
    }
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  it('passes calls on without the address headers', async () => {
    const { handler } = handlerFor()
    let seen: string[] = []
    const url = await listen(async (r) => {
      seen = [...r.headers.keys()]
      return handler(r)
    })
    const headers = {
      origin: ORIGIN,
      'content-type': 'application/json',
      'x-forwarded-for': '192.0.2.1',
      'user-agent': 'someone',
    }
    const init = { method: 'POST', headers, body: JSON.stringify(call) }
    const response = await fetch(url, init)
    expect(await response.json()).toMatchObject({ status: 'done' })
    expect(seen.sort()).toEqual(['content-type', 'origin'])
    expect((await fetch(url, { headers })).status).toBe(405)
  })

  it('refuses a body that is too long and keeps serving', async () => {
    const url = await listen(handlerFor().handler)
    const headers = { origin: ORIGIN, 'content-type': 'application/json' }
    for (const bytes of [2_000, 3_000_000]) {
      const body = JSON.stringify({ ...call, data: `0x${'00'.repeat(bytes)}` })
      const response = await fetch(url, { method: 'POST', headers, body })
      expect(response.status).toBe(413)
      expect(await response.json()).toEqual({ error: 'too_large' })
    }
    const next = await fetch(url, { method: 'POST', headers, body: JSON.stringify(call) })
    expect(await next.json()).toMatchObject({ status: 'done' })
  })

  it('answers and closes when the client never finishes a long body', async () => {
    const url = await listen(handlerFor().handler)
    const socket = connect(Number(new URL(url).port), '127.0.0.1')
    socket.write(
      `POST / HTTP/1.1\r\nhost: relay\r\norigin: ${ORIGIN}\r\n` +
        `content-type: application/json\r\ncontent-length: 3000000\r\n\r\n${'0'.repeat(200_000)}`
    )
    let answer = ''
    for await (const chunk of socket) answer += chunk
    expect(answer).toMatch(/^HTTP\/1\.1 413 /)
    expect(answer).toMatch(/\r\nconnection: close\r\n/i)
    expect(answer).toContain('{"error":"too_large"}')
  })

  it('passes on the one header that is named for the client', async () => {
    let seen: Headers | undefined
    const url = await listen(async (r) => {
      seen = r.headers
      return new Response('{}')
    }, 'x-real-ip')
    const headers = { 'x-real-ip': '192.0.2.1', 'x-forwarded-for': '192.0.2.9' }
    await fetch(url, { headers })
    expect([...seen!]).toEqual([['x-real-ip', '192.0.2.1']])
  })

  /** A server whose handler waits until the test lets go. */
  async function heldServer() {
    let release = () => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    let reached = () => {}
    const asked = new Promise<void>((resolve) => (reached = resolve))
    const state = { finished: false, stopped: false }
    const { server, stop } = createNodeServer(async (request) => {
      reached()
      await (request.method === 'POST' ? request.text() : released)
      state.finished = true
      return new Response('{}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const stopWithin = (ms: number) => stop(ms).then(() => void (state.stopped = true))
    return { port, url: `http://127.0.0.1:${port}`, asked, release, state, stopWithin, server }
  }

  it('lets an open request finish when it stops', async () => {
    const { url, asked, release, state, stopWithin, server } = await heldServer()
    const open = fetch(url)
    await asked
    const stopping = stopWithin(10_000)
    expect(server.listening).toBe(false)
    expect(state.stopped).toBe(false)
    release()
    const response = await open
    expect(response.headers.get('connection')).toBe('close')
    expect(await response.text()).toBe('{}')
    await stopping
  })

  it('finishes a request that arrives behind another one while it stops', async () => {
    const answers: string[] = []
    let release = () => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    const { server, stop } = createNodeServer(async (request) => {
      const { pathname } = new URL(request.url)
      await (pathname === '/1' ? released : new Promise((resolve) => setTimeout(resolve, 100)))
      answers.push(pathname)
      return new Response('{}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const socket = connect((server.address() as AddressInfo).port, '127.0.0.1')
    socket.on('error', () => {}).resume()
    const get = (path: string) => `GET ${path} HTTP/1.1\r\nhost: relay\r\n\r\n`
    await new Promise<void>((resolve) => socket.write(get('/1'), () => resolve()))
    await new Promise((resolve) => setTimeout(resolve, 50))
    const stopping = stop(10_000)
    socket.write(get('/2'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    const started = answers.length
    release()
    await stopping
    expect(started).toBe(0)
    // Whatever began was finished, and nothing begins after the end.
    const finished = [...answers]
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(answers).toEqual(finished)
    expect(finished[0]).toBe('/1')
  })

  it('finishes a request when it stops even if the client has left', async () => {
    const { url, asked, release, state, stopWithin } = await heldServer()
    const client = new AbortController()
    const open = fetch(url, { signal: client.signal }).catch(() => 'left')
    await asked
    client.abort()
    expect(await open).toBe('left')
    const stopping = stopWithin(10_000)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(state).toEqual({ finished: false, stopped: false })
    release()
    await stopping
    expect(state).toEqual({ finished: true, stopped: true })
  })

  it.each([
    ['half its headers', 'GET / HTTP/1.1\r\nhost: relay\r\n', 10_000],
    ['half its body', 'POST / HTTP/1.1\r\nhost: relay\r\ncontent-length: 9\r\n\r\n{', 200],
  ])('does not wait for a client that sent only %s', async (_name, text, deadline) => {
    const { port, stopWithin } = await heldServer()
    const socket = connect(port, '127.0.0.1')
    const ended = new Promise((resolve) => socket.on('close', resolve).on('error', () => {}))
    await new Promise<void>((resolve) => socket.write(text, () => resolve()))
    await new Promise((resolve) => setTimeout(resolve, 100))
    const started = Date.now()
    await stopWithin(deadline)
    await ended
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  it('answers when the handler itself fails', async () => {
    const url = await listen(async () => {
      throw new Error('boom')
    })
    expect((await fetch(url)).status).toBe(400)
  })
})

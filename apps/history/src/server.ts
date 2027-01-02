// SPDX-License-Identifier: GPL-3.0-or-later
// Serves the files over HTTP, the same to everyone. It reads the method and the path of a request and
// nothing else, and writes nothing about it anywhere.
import { createReadStream } from 'node:fs'
import { type Server, type ServerResponse, createServer } from 'node:http'
import { pipeline } from 'node:stream/promises'
import type { Service } from './service.js'

const MOST_CONNECTIONS = 1_000
const HEADERS = {
  'access-control-allow-origin': '*',
  'cross-origin-resource-policy': 'cross-origin',
  'x-content-type-options': 'nosniff',
}
const CACHE = {
  head: 'public, max-age=10',
  // It is never another file, but it goes away.
  tail: 'public, max-age=600',
  piece: 'public, max-age=31536000, immutable',
  none: 'no-store',
} as const

interface Answer {
  readonly status: number
  readonly headers?: Readonly<Record<string, string | number>>
  readonly body?: string
  readonly path?: string
}

const json = (status: number, body: string, cache: string): Answer => ({
  status,
  headers: {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
    'cache-control': cache,
  },
  body,
})
const problem = (status: number, error: string): Answer =>
  json(status, JSON.stringify({ error }), CACHE.none)

/** The answer to a path. One with a question in it, after a `?`, has none. */
export function answer(service: Service, root: string, method: string, url: string): Answer {
  if (method === 'OPTIONS') {
    const allow = { 'access-control-allow-methods': 'GET, HEAD', 'access-control-max-age': 86400 }
    return { status: 204, headers: allow }
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const { headers, ...rest } = problem(405, 'method_not_allowed')
    return { ...rest, headers: { ...headers, allow: 'GET, HEAD, OPTIONS' } }
  }
  if (url === '/health') {
    const { health } = service
    return json(health.ok ? 200 : 503, JSON.stringify(health), CACHE.none)
  }
  if (!url.startsWith(root)) return problem(404, 'not_found')
  const name = url.slice(root.length)
  if (name === 'head.json') {
    const { head } = service
    return head === undefined ? problem(503, 'not_ready') : json(200, head, CACHE.head)
  }
  // Only a name that a head gave out is a file here.
  const piece = service.file(name)
  if (!piece) return problem(404, 'not_found')
  const headers = {
    'content-type': 'application/octet-stream',
    'content-length': piece.length,
    'cache-control': name.startsWith('tail-') ? CACHE.tail : CACHE.piece,
  }
  return { status: 200, headers, path: service.disk.path(name) }
}

async function respond(outgoing: ServerResponse, method: string, found: Answer): Promise<void> {
  const { status, headers, body, path } = found
  const send = () => outgoing.writeHead(status, { ...HEADERS, ...headers })
  if (method === 'HEAD' || path === undefined) {
    send().end(method === 'HEAD' ? undefined : body)
    return
  }
  const file = createReadStream(path)
  // The headers wait for the file, because it can be gone.
  await new Promise((resolve, reject) => file.once('open', resolve).once('error', reject))
  await pipeline(file, send())
}

export interface HistoryServer {
  readonly server: Server
  /** Takes no new requests and gives the running ones some time. */
  stop(deadlineMs: number): Promise<void>
}

export function createHistoryServer(service: Service, chain: number, vault: bigint): HistoryServer {
  const root = `/v1/${chain}/0x${vault.toString(16).padStart(40, '0')}/`
  const server = createServer({ maxHeaderSize: 16_384 }, (incoming, outgoing) => {
    const { method = '', url = '' } = incoming
    incoming.resume() // a body says nothing that is read here
    respond(outgoing, method, answer(service, root, method, url)).catch(() => {
      // The file couldn't be read, or the client left.
      if (outgoing.headersSent) return void outgoing.destroy()
      const { status, headers, body } = problem(503, 'unavailable')
      outgoing.writeHead(status, { ...HEADERS, ...headers }).end(body)
    })
  })
  server.maxConnections = MOST_CONNECTIONS
  server.requestTimeout = 10_000
  server.headersTimeout = 10_000
  // Whoever stops reading loses the connection.
  server.timeout = 30_000
  return {
    server,
    async stop(deadlineMs) {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      server.closeIdleConnections()
      const timer = setTimeout(() => server.closeAllConnections(), deadlineMs)
      await closed
      clearTimeout(timer)
    },
  }
}

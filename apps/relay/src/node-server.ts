// SPDX-License-Identifier: GPL-3.0-or-later
import { type IncomingMessage, type Server, createServer } from 'node:http'
import { Readable } from 'node:stream'
import type { Handler } from './handler'

function toRequest(incoming: IncomingMessage): Request {
  const headers = new Headers()
  // The only two headers the handler reads. The rest, with any address in it, stops here.
  for (const name of ['origin', 'content-type']) {
    const value = incoming.headers[name]
    if (typeof value === 'string') headers.set(name, value)
  }
  const method = incoming.method ?? 'GET'
  const withBody = method !== 'GET' && method !== 'HEAD'
  return new Request(new URL(incoming.url ?? '/', 'http://relay'), {
    method,
    headers,
    ...(withBody && { body: Readable.toWeb(incoming) as ReadableStream, duplex: 'half' }),
  })
}

/** Serves the handler with Node's own HTTP server. */
export function createNodeServer(handler: Handler): Server {
  const server = createServer((incoming, outgoing) => {
    void (async () => {
      const response = await handler(toRequest(incoming))
      outgoing.writeHead(response.status, Object.fromEntries(response.headers))
      outgoing.end(await response.text())
    })().catch(() => {
      // Such as a URL that doesn't parse, or a client that left.
      if (!outgoing.headersSent) outgoing.writeHead(400)
      outgoing.end()
    })
  })
  server.requestTimeout = 30_000
  return server
}

// SPDX-License-Identifier: GPL-3.0-or-later
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import type { Socket } from 'node:net'
import { ReadableStream } from 'node:stream/web'
import type { Handler } from './handler'

/** How long a refused client has to finish sending. */
const DISCARD_MS = 2_000

function toRequest(incoming: IncomingMessage, names: readonly string[]): Request {
  const headers = new Headers()
  // Only what the handler reads. The rest stops here.
  for (const name of names) {
    const value = incoming.headers[name]
    if (typeof value === 'string') headers.set(name, value)
  }
  const method = incoming.method ?? 'GET'
  const withBody = method !== 'GET' && method !== 'HEAD'
  return new Request(new URL(incoming.url ?? '/', 'http://relay'), {
    method,
    headers,
    // Not destroyed when the handler stops reading, or the socket would close before the answer.
    ...(withBody && {
      body: ReadableStream.from(incoming.iterator({ destroyOnReturn: false })) as BodyInit,
      duplex: 'half',
    }),
  })
}

/**
 * Reads the rest of a refused request and drops it. A client that is still sending when the
 * connection closes gets a broken connection instead of the answer.
 */
async function discard(incoming: IncomingMessage): Promise<void> {
  if (incoming.complete || incoming.destroyed) return
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, DISCARD_MS)
    incoming.once('end', done).once('close', done).resume()
  })
}

export interface NodeServer {
  readonly server: Server
  /**
   * Takes no new connections and resolves once every request that was running has finished, even if
   * its client has left. After the deadline it doesn't wait for the rest.
   */
  stop(deadlineMs: number): Promise<void>
}

async function respond(
  handler: Handler,
  names: readonly string[],
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  listening: () => boolean
): Promise<void> {
  let body = ''
  try {
    const response = await handler(toRequest(incoming, names))
    await discard(incoming)
    // Or the client would send its next request on a connection that is about to end: when the
    // server stops, and after a request that was too long to read whole.
    if (!listening() || !incoming.complete) outgoing.setHeader('connection', 'close')
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    body = await response.text()
  } catch {
    // Such as a URL that doesn't parse, or a client that left.
    if (!outgoing.headersSent && !outgoing.destroyed) outgoing.writeHead(400)
  }
  await new Promise<void>((resolve) => {
    // The socket is gone once a request was cut off, whatever its type says.
    const socket = incoming.socket as Socket | null
    if (outgoing.destroyed || socket?.destroyed) return resolve()
    outgoing.once('close', resolve)
    outgoing.end(body, resolve)
  })
}

/**
 * Serves the handler with Node's own HTTP server. `clientHeader` is the one header with an address
 * that is passed on, for the limit by client.
 */
export function createNodeServer(handler: Handler, clientHeader?: string): NodeServer {
  const names = ['origin', 'content-type', ...(clientHeader ? [clientHeader] : [])]
  const running = new Set<Promise<void>>()
  const server = createServer((incoming, outgoing) => {
    const request = respond(handler, names, incoming, outgoing, () => server.listening)
      // Nothing about one request may stop the process.
      .catch(() => void outgoing.destroy())
      .finally(() => running.delete(request))
    running.add(request)
  })
  server.requestTimeout = 30_000

  /** A request can still arrive on a connection that was busy, so look again after each round. */
  async function finishAll(): Promise<void> {
    while (running.size > 0) await Promise.all(running)
  }

  return {
    server,
    async stop(deadlineMs) {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      let timer: NodeJS.Timeout | undefined
      const deadline = new Promise<void>((resolve) => (timer = setTimeout(resolve, deadlineMs)))
      await Promise.race([finishAll(), deadline])
      clearTimeout(timer)
      // What is left is idle or never sent a whole request.
      server.closeAllConnections()
      await closed
    },
  }
}

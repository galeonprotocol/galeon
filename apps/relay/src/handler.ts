// SPDX-License-Identifier: GPL-3.0-or-later
// HTTP in and out, on the web's own Request and Response, so any host can run it.
import type { Hex } from 'viem'
import type { ClientLimits } from './clients'
import { ERROR_STATUS, RelayError } from './errors'
import type { Relay } from './relay'

export type Handler = (request: Request) => Promise<Response>

export interface HandlerOptions {
  /** Called on each request, so a host can start before its configuration is checked. */
  readonly relay: () => Promise<Pick<Relay, 'send' | 'status'>>
  readonly origins: readonly string[]
  readonly vault: string
  readonly maxDataBytes: number
  /** Without it, only the limits that everyone shares apply. */
  readonly clients?: Pick<ClientLimits, 'check'>
  /** Receives a fixed code and the failing dependency, and nothing about the request. */
  readonly log?: (line: string) => void
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
  }
}

/** Reads the body and stops as soon as it is too long, whatever its headers say. */
async function readBody(request: Request, maxBytes: number): Promise<string> {
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for await (const chunk of request.body ?? []) {
    size += (chunk as Uint8Array).length
    if (size > maxBytes) throw new RelayError('too_large')
    text += decoder.decode(chunk as Uint8Array, { stream: true })
  }
  return text + decoder.decode()
}

/** Accepts these fields and no others, so a value or a chain can't be passed unnoticed. */
function parseFields(text: string, names: readonly string[]): Record<string, string> {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new RelayError('bad_request')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new RelayError('bad_request')
  const entries = Object.entries(body)
  if (entries.length !== names.length) throw new RelayError('bad_request')
  if (entries.some(([name, value]) => !names.includes(name) || typeof value !== 'string'))
    throw new RelayError('bad_request')
  return body as Record<string, string>
}

function hex(value: string | undefined, bytes?: number): Hex {
  if (!value || !/^0x([0-9a-f]{2})*$/i.test(value)) throw new RelayError('bad_request')
  if (bytes !== undefined && value.length !== 2 + bytes * 2) throw new RelayError('bad_request')
  return value.toLowerCase() as Hex
}

export function createHandler(options: HandlerOptions): Handler {
  const { origins, vault, maxDataBytes, log = (line) => console.error(line) } = options
  // Two characters for each byte, and room for the field names and the address.
  const maxBody = maxDataBytes * 2 + 256

  async function answer(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname !== '/' && pathname !== '/status') throw new RelayError('not_found')
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 })
    if (request.method !== 'POST') throw new RelayError('method_not_allowed')
    // JSON makes browsers ask first, so another site can't post here in someone's name.
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? ''))
      throw new RelayError('bad_request')
    options.clients?.check(request.headers, pathname === '/status' ? 'status' : 'send')
    const text = await readBody(request, maxBody)

    if (pathname === '/status') {
      const id = hex(parseFields(text, ['id']).id, 32)
      const relay = await options.relay()
      return Response.json(await relay.status(id))
    }
    const fields = parseFields(text, ['to', 'data'])
    const data = hex(fields.data)
    if (hex(fields.to, 20) !== vault.toLowerCase()) throw new RelayError('call_not_allowed')
    const relay = await options.relay()
    const result = await relay.send(data)
    return Response.json(result, { status: result.status === 'pending' ? 202 : 200 })
  }

  return async (request) => {
    const origin = request.headers.get('origin') ?? ''
    const known = origins.includes(origin)
    let response: Response
    try {
      if (!known) throw new RelayError('origin_not_allowed')
      response = await answer(request)
    } catch (error) {
      const { code, source } =
        error instanceof RelayError ? error : new RelayError('internal' as const)
      if (ERROR_STATUS[code] >= 500) log(`relay: ${code}${source ? ` (${source})` : ''}`)
      response = Response.json({ error: code }, { status: ERROR_STATUS[code] })
    }
    response.headers.set('cache-control', 'no-store')
    response.headers.set('vary', 'origin')
    if (known)
      for (const [name, value] of Object.entries(corsHeaders(origin)))
        response.headers.set(name, value)
    return response
  }
}

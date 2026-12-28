// SPDX-License-Identifier: GPL-3.0-or-later
import { BaseError } from 'viem'

/** Every error the relay can answer, with its HTTP status. Callers may rely on these names. */
export const ERROR_STATUS = {
  bad_request: 400,
  origin_not_allowed: 403,
  call_not_allowed: 403,
  not_found: 404,
  method_not_allowed: 405,
  already_sent: 409,
  in_progress: 409,
  too_many_reverts: 409,
  too_large: 413,
  would_revert: 422,
  too_much_gas: 422,
  busy: 429,
  daily_limit: 429,
  internal: 500,
  sponsor_refused: 502,
  unavailable: 503,
} as const

export type ErrorCode = keyof typeof ERROR_STATUS

/** Which dependency failed. It is logged and never sent to the caller. */
export type Source = 'chain' | 'bundler' | 'paymaster' | 'store'

export class RelayError extends Error {
  override readonly name = 'RelayError'
  constructor(
    readonly code: ErrorCode,
    readonly source?: Source
  ) {
    super(code)
  }
}

/** The JSON-RPC error number in a viem error, when the other side did answer. */
export function rpcCode(error: unknown): number | undefined {
  if (!(error instanceof BaseError)) return undefined
  const found = error.walk((e) => typeof (e as { code?: unknown }).code === 'number')
  return (found as { code?: number } | null)?.code
}

/** Text of a viem error and its causes, to classify it. It holds calldata, so never log it. */
export function errorText(error: unknown): string {
  const parts: string[] = []
  for (let e = error; e instanceof Error && parts.length < 10; e = e.cause) {
    parts.push(e.message, String((e as { details?: unknown }).details ?? ''))
  }
  return parts.join('\n')
}

/** Runs a request to a dependency. Whatever goes wrong becomes `unavailable`. */
export async function reach<T>(source: Source, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof RelayError) throw error
    throw new RelayError('unavailable', source)
  }
}

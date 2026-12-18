// SPDX-License-Identifier: GPL-3.0-or-later
// Typed, key-sorted local transcript for comparisons and digests. No ABI implied.
import { sha256Hex } from './bytes.js'
import { check } from './errors.js'

export type Canonical =
  | bigint
  | number
  | string
  | boolean
  | null
  | readonly Canonical[]
  | { readonly [key: string]: Canonical }

export function canonical(x: Canonical): string {
  if (typeof x === 'bigint') return 'i' + x
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']'
  if (x !== null && typeof x === 'object') {
    const obj = x as { readonly [key: string]: Canonical }
    const body = Object.keys(obj)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonical(obj[k]))
    return '{' + body.join(',') + '}'
  }
  check(x !== undefined, 'missing field')
  return JSON.stringify(x)
}

export const digest = (x: Canonical): string => sha256Hex(canonical(x))
export const same = (a: Canonical, b: Canonical): boolean => canonical(a) === canonical(b)

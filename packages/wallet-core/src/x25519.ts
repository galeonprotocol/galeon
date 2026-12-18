// SPDX-License-Identifier: GPL-3.0-or-later
// X25519 backends for opening envelopes: pure JS everywhere, WebAssembly where it loads.
import { x25519 } from '@noble/curves/ed25519.js'

/** A synchronous X25519. `shared` returns `null` for a peer key no envelope may carry. */
export interface X25519 {
  readonly name: 'noble' | 'sodium'
  publicKey(secret: Uint8Array): Uint8Array
  shared(secret: Uint8Array, peer: Uint8Array): Uint8Array | null
}

/** Low-order and all-zero results are the only failures both backends raise for valid sizes. */
function guarded(fn: () => Uint8Array): Uint8Array | null {
  try {
    return fn()
  } catch {
    return null
  }
}

/** Audited pure-JS X25519 from `@noble/curves`. Slower, but needs no WebAssembly. */
export const nobleX25519: X25519 = Object.freeze({
  name: 'noble' as const,
  publicKey: (secret: Uint8Array) => x25519.getPublicKey(secret),
  shared: (secret: Uint8Array, peer: Uint8Array) =>
    guarded(() => x25519.getSharedSecret(secret, peer)),
})

let sodium: Promise<X25519> | undefined

/**
 * libsodium's X25519, compiled to WebAssembly. Loaded once, on first use. Rejects when the
 * module can't load; callers then keep {@link nobleX25519}.
 */
export function loadSodiumX25519(): Promise<X25519> {
  sodium ??= import('libsodium-wrappers').then(async (m) => {
    const s = m.default
    await s.ready
    return Object.freeze({
      name: 'sodium' as const,
      publicKey: (secret: Uint8Array) => s.crypto_scalarmult_base(secret),
      shared: (secret: Uint8Array, peer: Uint8Array) =>
        guarded(() => s.crypto_scalarmult(secret, peer)),
    })
  })
  return sodium
}

/** The WebAssembly backend if it loads, else the pure-JS one. */
export async function fastestX25519(): Promise<X25519> {
  try {
    return await loadSodiumX25519()
  } catch {
    return nobleX25519
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// X25519 backends for opening envelopes: pure JS everywhere, WebAssembly where it loads.
import { x25519 } from '@noble/curves/ed25519.js'
import { toBigInt } from './bytes.js'

/** A synchronous X25519. `shared` returns `null` for a peer key no envelope may carry. */
export interface X25519 {
  readonly name: 'noble' | 'sodium'
  publicKey(secret: Uint8Array): Uint8Array
  shared(secret: Uint8Array, peer: Uint8Array): Uint8Array | null
}

const P = 2n ** 255n - 19n
/** Public keys of small order (RFC 7748, section 6.1). Nothing secret comes out of them. */
const SMALL_ORDER = new Set([
  0n,
  1n,
  P - 1n,
  325606250916557431795983626356110631294008115727848805560023387167927233504n,
  39382357235489614581723060781553021112529911719440698176882885853963445705823n,
])

/** X25519 ignores the highest bit and reduces the rest, so one key has several encodings. */
const isSmallOrder = (peer: Uint8Array): boolean =>
  SMALL_ORDER.has((toBigInt(peer.slice().reverse()) % 2n ** 255n) % P)

/**
 * Both backends refuse a peer key of small order, and then the envelope is not ours. Any other
 * failure is a broken engine. It is thrown, because hiding it would hide money.
 */
function guarded(peer: Uint8Array, fn: () => Uint8Array): Uint8Array | null {
  try {
    return fn()
  } catch (err) {
    if (peer.length === 32 && isSmallOrder(peer)) return null
    throw err
  }
}

/** Audited pure-JS X25519 from `@noble/curves`. Slower, but needs no WebAssembly. */
export const nobleX25519: X25519 = Object.freeze({
  name: 'noble' as const,
  publicKey: (secret: Uint8Array) => x25519.getPublicKey(secret),
  shared: (secret: Uint8Array, peer: Uint8Array) =>
    guarded(peer, () => x25519.getSharedSecret(secret, peer)),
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
        guarded(peer, () => s.crypto_scalarmult(secret, peer)),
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

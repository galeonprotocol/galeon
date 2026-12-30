// SPDX-License-Identifier: GPL-3.0-or-later
// Wallet keys derived from a seed phrase. Nothing here is stored or serialised.
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { HDKey } from '@scure/bip32'
import { concatBytes, toBigInt, toHex, uint, utf8ToBytes } from './bytes.js'
import { type VaultConfig, domain, vaultConfig } from './config.js'
import { kem } from './envelope-suite.js'
import { check } from './errors.js'
import { FIELD_BYTES, H, reduce } from './field.js'
import { type Language, phraseSeed } from './phrase.js'

/** Search limits used when deriving and when restoring. */
export const BOUNDS = Object.freeze({ owner: 3, program: 15, rotation: 15 })
export type BoundName = keyof typeof BOUNDS

/** Returns `x` if it is an integer in `0..BOUNDS[name]`. */
export function bound(name: BoundName, x: number): number {
  check(Number.isInteger(x) && x >= 0 && x <= BOUNDS[name], 'search limit reached')
  return x
}

/** Public key record a wallet publishes. `pub` is the X25519 viewing key in hex. */
export interface Registration {
  readonly owner: bigint
  readonly auth: bigint
  readonly nkh: bigint
  readonly pub: string
}

export interface DeriveOptions {
  readonly index?: number
  readonly rotation?: number
  readonly language?: Language
}

/** Ethereum address of a secp256k1 public key, as an integer. */
export function addressOf(publicKey: Uint8Array): bigint {
  const full = secp256k1.Point.fromBytes(publicKey).toBytes(false)
  return toBigInt(keccak_256(full.subarray(1)).subarray(-20))
}

/** Chain, vault address and version, so that no two vaults share a key or an address. */
const deployment = (c: VaultConfig): Uint8Array => concatBytes(domain(c), uint(c.version, 8))

/**
 * BIP-32 path of an owner key. Four hardened steps come from the SHA-256 of the deployment, with
 * 31 bits each, the most a step can hold. One step would be too few: somebody could look for a
 * vault address that gives people the same owner address as another vault.
 */
export function ownerPath(config: VaultConfig, index: number): string {
  const hash = sha256(concatBytes(utf8ToBytes('Galeon/owner/1'), deployment(vaultConfig(config))))
  const steps = [0, 4, 8, 12].map((at) => `${toBigInt(hash.subarray(at, at + 4)) >> 1n}'`)
  return `m/44'/60'/${steps.join('/')}/0/${index}`
}

export async function deriveKeys(
  phrase: string,
  config: VaultConfig,
  options: DeriveOptions = {}
): Promise<WalletKeys> {
  const c = vaultConfig(config)
  const index = bound('owner', options.index ?? 0)
  const rotation = bound('rotation', options.rotation ?? 0)
  const seed = phraseSeed(phrase, options.language)
  try {
    const node = HDKey.fromMasterSeed(seed).derive(ownerPath(c, index))
    check(node.publicKey, 'owner key')
    const owner = addressOf(node.publicKey)
    node.wipePrivateData()
    const salt = concatBytes(utf8ToBytes('GALEON/PPv2/'), deployment(c))
    const app = hkdf(sha256, seed, salt, utf8ToBytes('galeon-app-v1'), 32)
    const keys = new WalletKeys(c, owner, index, rotation, app)
    await keys.init()
    return keys
  } finally {
    seed.fill(0)
  }
}

/**
 * Lends the owner's signing key to `use` and clears it afterwards. The library may keep
 * temporaries of its own.
 */
export function withOwnerKey<T>(
  phrase: string,
  config: VaultConfig,
  options: DeriveOptions,
  use: (key: Uint8Array) => T
): T {
  const seed = phraseSeed(phrase, options.language)
  try {
    const path = ownerPath(config, bound('owner', options.index ?? 0))
    const node = HDKey.fromMasterSeed(seed).derive(path)
    try {
      check(node.privateKey, 'owner key')
      return use(node.privateKey)
    } finally {
      node.wipePrivateData()
    }
  } finally {
    seed.fill(0)
  }
}

/**
 * Keys of one owner index and rotation. Secret parts live in private fields and are
 * left out of JSON, structured clones and console output.
 */
export class WalletKeys {
  readonly config: VaultConfig
  readonly owner: bigint
  readonly index: number
  readonly rotation: number
  #app: Uint8Array
  #view: CryptoKeyPair | undefined
  #pub = ''

  /** @internal Use {@link deriveKeys}. */
  constructor(c: VaultConfig, owner: bigint, index: number, rotation: number, app: Uint8Array) {
    this.config = c
    this.owner = owner
    this.index = index
    this.rotation = rotation
    this.#app = app
  }

  /** @internal */
  async init(): Promise<void> {
    const view = await kem.deriveKeyPair(this.#derive('VIEW', 32, uint(0, 4)))
    this.#view = view
    this.#pub = toHex(new Uint8Array(await kem.serializePublicKey(view.publicKey)))
  }

  #derive(tag: string, size: number, ...parts: Uint8Array[]): Uint8Array {
    const info = concatBytes(utf8ToBytes(tag + '\0'), ...parts)
    return hkdf(sha256, this.#app, uint(this.index, 4), info, size)
  }

  #scalar(tag: string, ...parts: Uint8Array[]): bigint {
    return reduce(this.#derive(tag, 48, ...parts))
  }

  /** Nullifying key. Derived on each call. */
  get nk(): bigint {
    return this.#scalar('NK')
  }

  /** Revocation key of this rotation. Derived on each call. */
  get rk(): bigint {
    return this.#scalar('RK', uint(this.rotation, 8))
  }

  /** X25519 viewing key pair, used to open envelopes. */
  get view(): CryptoKeyPair {
    check(this.#view, 'keys not ready')
    return this.#view
  }

  get registration(): Registration {
    return { owner: this.owner, auth: H(0n, this.rk), nkh: H(this.nk), pub: this.#pub }
  }

  /** Note secret for a tag and integer arguments, bound to the chain and vault. */
  secret(tag: string, ...args: bigint[]): bigint {
    const parts = args.map((x) => uint(x, FIELD_BYTES))
    return this.#scalar(tag, domain(this.config), ...parts)
  }

  /** Secret of a grant output: program, person, period and slot. */
  grantSecret(program: number, person: bigint, period: bigint, slot: bigint): bigint {
    return this.secret('PAY', BigInt(bound('program', program)), person, period, slot)
  }

  /** Public fields only. Secret keys are never serialised. */
  toJSON(): { owner: string; index: number; rotation: number } {
    return { owner: this.owner.toString(), index: this.index, rotation: this.rotation }
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return `WalletKeys { owner: ${this.owner}, index: ${this.index}, rotation: ${this.rotation} }`
  }
}

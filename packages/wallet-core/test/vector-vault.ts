// SPDX-License-Identifier: GPL-3.0-or-later
// The checks of a vault, as far as the shared vectors go. Not a vault design. It verifies every
// proof for real, from the 512 bytes and the committed keys.
import { bls12_381 as bls } from '@noble/curves/bls12-381.js'
import { readFileSync } from 'node:fs'
import { type CircuitName, MODULUS } from '../src/index.js'
import { fromHex, toBigInt } from '../src/bytes.js'
import {
  type Call,
  type Refusal,
  type Terms,
  bare,
  byName,
  contextOf,
  read,
  signals as file,
  trees,
  vault,
} from './vector-calls.js'

export interface ProofFile {
  proofs: {
    name: string
    circuit: CircuitName
    a: string[]
    b: string[][]
    c: string[]
    bytes: string
  }[]
  altered: { name: string; of: string; bytes: string }[]
}
export const proofs = read<ProofFile>('proofs')

const { G1, G2, fields } = bls
type G1Point = InstanceType<typeof G1.Point>
type G2Point = InstanceType<typeof G2.Point>

/** One coordinate: 64 bytes, big-endian, below the base field's size, so 16 or more are zero. */
function coordinate(bytes: Uint8Array): bigint {
  const x = toBigInt(bytes)
  if (x >= fields.Fp.ORDER) throw new Error('coordinate')
  return x
}

interface Points {
  a: G1Point
  b: G2Point
  c: G1Point
}

/** A (x, y), B (x.c0, x.c1, y.c0, y.c1) and C (x, y). Doesn't check what they are points of. */
export function readPoints(hex: string): Points {
  const bytes = fromHex(bare(hex))
  if (bytes.length !== 512) throw new Error('length')
  const [ax, ay, bx0, bx1, by0, by1, cx, cy] = Array.from({ length: 8 }, (_, i) =>
    coordinate(bytes.subarray(64 * i, 64 * i + 64))
  )
  const a = G1.Point.fromAffine({ x: ax, y: ay })
  const b = G2.Point.fromAffine({ x: { c0: bx0, c1: bx1 }, y: { c0: by0, c1: by1 } })
  const c = G1.Point.fromAffine({ x: cx, y: cy })
  return { a, b, c }
}

/** Throws unless all three are on the curve and in the subgroup. */
export function decodeProof(hex: string): Points {
  const points = readPoints(hex)
  for (const point of [points.a, points.b, points.c]) point.assertValidity()
  return points
}

interface KeyFile {
  vk_alpha_1: string[]
  vk_beta_2: string[][]
  vk_gamma_2: string[][]
  vk_delta_2: string[][]
  IC: string[][]
}
const key = (circuit: CircuitName): KeyFile => {
  const url = new URL(`../../circuits/keys/${circuit}.vk.json`, import.meta.url)
  return JSON.parse(readFileSync(url, 'utf8')) as KeyFile
}
const g1 = ([x, y]: string[]) => G1.Point.fromAffine({ x: BigInt(x), y: BigInt(y) })
const fp2 = ([c0, c1]: string[]) => ({ c0: BigInt(c0), c1: BigInt(c1) })
const g2 = ([x, y]: string[][]) => G2.Point.fromAffine({ x: fp2(x), y: fp2(y) })

/** Groth16: e(A, B) = e(alpha, beta) · e(IC · signals, gamma) · e(C, delta). */
export function verify(circuit: CircuitName, hex: string, signals: readonly bigint[]): boolean {
  let proof
  try {
    proof = decodeProof(hex)
  } catch {
    return false
  }
  const vk = key(circuit)
  const [first, ...rest] = vk.IC.map(g1)
  if (rest.length !== signals.length) return false
  const sum = rest.reduce((acc, p, i) => acc.add(p.multiplyUnsafe(signals[i])), first)
  const pairs = [
    { g1: proof.a.negate(), g2: proof.b },
    { g1: g1(vk.vk_alpha_1), g2: g2(vk.vk_beta_2) },
    { g1: sum, g2: g2(vk.vk_gamma_2) },
    { g1: proof.c, g2: g2(vk.vk_delta_2) },
  ]
  // A pair with the point at infinity counts as one, and the library doesn't take it.
  const product = bls.pairingBatch(pairs.filter((p) => !p.g1.is0() && !p.g2.is0()))
  return fields.Fp12.eql(product, fields.Fp12.ONE)
}

const rootAt = (tree: keyof typeof trees, size: number) => BigInt(trees[tree].roots[size].root)

/** Whether the signals say what the call and the vault's settings do. */
function termsMatch(circuit: CircuitName, signals: readonly bigint[], terms?: Terms): boolean {
  const expected: Record<string, string | bigint | undefined> = {
    tokenId: vault.token,
    tokenIdOut: vault.token,
    ...(circuit === 'deposit' && { outputCommitment: terms?.commitment, value: terms?.value }),
    ...(circuit === 'transact_1x1' && { amountOut: terms?.amountOut }),
  }
  return file.order[circuit].every(
    (name, i) => expected[name] === undefined || BigInt(expected[name]) === signals[i]
  )
}

/** Three registered owners and three approved payments. Deposits and the rest come as calls. */
export class VectorVault {
  readonly #spent = new Set<bigint>()
  readonly #made = new Set<bigint>()
  #leaves = 0

  /** The first reason to refuse the call, or `null` once it is accepted and recorded. */
  send(call: Call, change: Partial<Refusal> = {}): string | null {
    const signals = (change.signals ?? call.signals).map(BigInt)
    if (signals.some((x) => x >= MODULUS)) return 'noncanonical'
    const terms = call.terms && ({ ...call.terms, ...change.terms } as Terms)
    const time = BigInt(change.time ?? call.time!)
    if (terms && time >= BigInt(terms.deadline)) return 'deadline'
    const [nullifier] = signals
    const spends = call.circuit !== 'deposit'
    if (spends && this.#spent.has(nullifier)) return 'spent'
    if (!termsMatch(call.circuit, signals, terms)) return 'terms'
    if (call.circuit === 'ragequit' && !this.#made.has(signals[1])) return 'note'
    if (!this.#rootsMatch(call.circuit, signals)) return 'root'
    if (terms && contextOf(call.circuit, terms) !== signals.at(-1)) return 'context'
    const name = change.proof ?? call.name
    const { bytes } = byName([...proofs.proofs, ...proofs.altered], name)
    if (!verify(call.circuit, bytes, signals)) return 'proof'
    if (spends) this.#spent.add(nullifier)
    if (call.circuit !== 'ragequit') {
      this.#made.add(signals[spends ? 1 : 0])
      this.#leaves++
    }
    return null
  }

  #rootsMatch(circuit: CircuitName, signals: readonly bigint[]): boolean {
    return file.order[circuit].every((name, i) => {
      if (name === 'stateRoot') return signals[i] === rootAt('state', this.#leaves)
      if (name === 'keystoreRoot') return signals[i] === rootAt('keystore', 3)
      return name !== 'associationSetRoot' || signals[i] === rootAt('approved', 3)
    })
  }
}

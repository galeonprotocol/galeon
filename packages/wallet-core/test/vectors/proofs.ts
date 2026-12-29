// SPDX-License-Identifier: GPL-3.0-or-later
// Writes proofs.json: a real proof for every call in signals.json, and altered copies of one. Proofs
// are random, so each run gives other ones. Needed only when signals.json or the keys change, with
// the files that packages/circuits/README.md says how to download:
//   pnpm --filter @galeon/wallet-core exec tsx test/vectors/proofs.ts <their folder, absolute>
import { bls12_381 as bls } from '@noble/curves/bls12-381.js'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { type CircuitName } from '../../src/index.js'
import { requestOf, signals } from '../vector-calls.js'

interface Groth16Proof {
  pi_a: string[]
  pi_b: string[][]
  pi_c: string[]
}
interface SnarkJs {
  groth16: {
    fullProve(
      input: unknown,
      wasm: string,
      zkey: string
    ): Promise<{ proof: Groth16Proof; publicSignals: string[] }>
    verify(vkey: unknown, publicSignals: string[], proof: Groth16Proof): Promise<boolean>
    exportSolidityCallData(proof: Groth16Proof, publicSignals: string[]): Promise<string>
  }
}

const circuits = new URL('../../../circuits/', import.meta.url)
// snarkjs is a dependency of packages/circuits, not of this package.
const { groth16 } = createRequire(new URL('package.json', circuits))('snarkjs') as SnarkJs
const committed = (name: string) =>
  JSON.parse(readFileSync(new URL(`keys/${name}`, circuits), 'utf8'))
const manifest = committed('manifest.json') as { files: Record<string, { sha256: string }> }

function pinned(folder: string, name: string): string {
  const path = join(folder, name)
  const found = createHash('sha256').update(readFileSync(path)).digest('hex')
  if (found !== manifest.files[name].sha256) throw new Error(`${name} is not the published file`)
  return path
}

/** The first three arguments snarkjs prints for an EVM verifier: A, B and C for EIP-2537. */
async function proofBytes(proof: Groth16Proof): Promise<string> {
  const words = JSON.parse(`[${await groth16.exportSolidityCallData(proof, ['0'])}]`) as string[][]
  return '0x' + words.slice(0, 3).flat().map((w) => w.slice(2)).join('') // prettier-ignore
}

async function prove(folder: string, circuit: CircuitName, input: unknown, expected: string[]) {
  const [wasm, zkey] = ['wasm', 'zkey'].map((kind) => pinned(folder, `${circuit}.${kind}`))
  const { proof, publicSignals } = await groth16.fullProve(input, wasm, zkey)
  if (publicSignals.join() !== expected.join()) throw new Error('public signals')
  const valid = await groth16.verify(committed(`${circuit}.vk.json`), publicSignals, proof)
  if (!valid) throw new Error('proof')
  return proof
}

const P = bls.fields.Fp.ORDER

/**
 * `A` plus a point that every pairing sends to one. The proof's equation still holds, so only a
 * check that `A` is in the subgroup refuses it.
 */
function outsideSubgroup([ax, ay]: string[]): string[] {
  const a = bls.G1.Point.fromAffine({ x: BigInt(ax), y: BigInt(ay) })
  const { Fp } = bls.fields
  for (let x = 1n; ; x++) {
    const square = Fp.add(Fp.pow(x, 3n), 4n)
    if (!Fp.eql(Fp.pow(square, (P - 1n) / 2n), Fp.ONE)) continue
    const q = bls.G1.Point.fromAffine({ x, y: Fp.sqrt(square) })
    const torsion = q.multiplyUnsafe(bls.fields.Fr.ORDER - 1n).add(q)
    if (torsion.is0()) continue
    const moved = a.add(torsion).toAffine()
    return [String(moved.x), String(moved.y), '1']
  }
}

/** Copies of a valid proof that every verifier has to refuse. refusals.py lists their names. */
async function alterations(proof: Groth16Proof): Promise<Record<string, string>> {
  const { pi_a: a, pi_c: c } = proof
  const plus = (x: string, n: bigint) => String(BigInt(x) + n)
  const bytes = await proofBytes(proof)
  const vkey = committed('transact_1x1.vk.json') as { vk_beta_2: string[][] }
  return {
    'a negated': await proofBytes({ ...proof, pi_a: [a[0], String(P - BigInt(a[1])), '1'] }),
    'a and c swapped': await proofBytes({ ...proof, pi_a: c, pi_c: a }),
    'b replaced': await proofBytes({ ...proof, pi_b: vkey.vk_beta_2 }),
    'a off the curve': await proofBytes({ ...proof, pi_a: [a[0], plus(a[1], 1n), '1'] }),
    'a outside the subgroup': await proofBytes({ ...proof, pi_a: outsideSubgroup(a) }),
    'a coordinate at the base field size or above': await proofBytes({
      ...proof,
      pi_a: [plus(a[0], P), a[1], '1'],
    }),
    'padding not zero': '0x01' + bytes.slice(4),
    'all zero': '0x' + '00'.repeat(512),
  }
}

const proofs = []
let altered: { name: string; of: string; bytes: string }[] = []
for (const call of signals.calls) {
  const { circuit, input } = await requestOf(call)
  const proof = await prove(process.argv[2], circuit, input, call.signals)
  const { pi_a: a, pi_b: b, pi_c: c } = proof
  const points = { a: a.slice(0, 2), b: b.slice(0, 2), c: c.slice(0, 2) }
  proofs.push({ name: call.name, circuit, ...points, bytes: await proofBytes(proof) })
  if (call.name === 'withdraw') {
    const copies = Object.entries(await alterations(proof))
    altered = copies.map(([name, bytes]) => ({ name, of: call.name, bytes }))
  }
}
const text = JSON.stringify({ proofs, altered }, null, 2)
writeFileSync(new URL('proofs.json', import.meta.url), text + '\n')
process.exit(0) // snarkjs keeps its threads open

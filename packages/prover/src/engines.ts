// SPDX-License-Identifier: GPL-3.0-or-later
// Both provers behind one shape: read a key once, then prove witnesses with it.
import { groth16, wtns, zKey } from 'snarkjs'
import type { CircuitInput } from '@galeon/wallet-core'
import { type Groth16Result, ProverError, type ProverErrorCode } from './protocol.js'

export interface LoadedKey {
  prove(witness: Uint8Array): Promise<Groth16Result>
  /** Gives the key's memory back. */
  free(): void
}
export type Engine = (zkey: Uint8Array) => Promise<LoadedKey>

/** The part of the compiled Rust module used here. */
export interface RustModule {
  Prover: new (zkey: Uint8Array) => { prove(wtns: Uint8Array): Uint8Array; free(): void }
}

/** A trap or a lack of memory breaks the engine. Anything else thrown is a refusal. */
const refused = (err: unknown, code: ProverErrorCode) =>
  err instanceof WebAssembly.RuntimeError || err instanceof RangeError
    ? new ProverError('engine', true)
    : new ProverError(code)

/** Runs circom's generator, which fails when the input breaks the circuit's rules. */
export async function calculateWitness(wasm: Uint8Array, input: CircuitInput): Promise<Uint8Array> {
  const out: { type: 'mem'; data?: Uint8Array } = { type: 'mem' }
  try {
    await wtns.calculate(input, { type: 'mem', data: wasm }, out)
  } catch (err) {
    throw refused(err, 'witness')
  }
  if (!out.data) throw new ProverError('witness')
  return out.data
}

/** Little-endian bytes to decimal. */
function decimal(bytes: Uint8Array): string {
  let x = 0n
  for (let i = bytes.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(bytes[i])
  return x.toString()
}

const COORDINATE = 48
const SIGNAL = 32

/** The Rust prover's bytes as a snarkjs proof and its public signals. */
export function decodeProof(bytes: Uint8Array): Groth16Result {
  const c = (i: number) => decimal(bytes.subarray(COORDINATE * i, COORDINATE * (i + 1)))
  const publicSignals: string[] = []
  for (let at = 8 * COORDINATE; at < bytes.length; at += SIGNAL) {
    publicSignals.push(decimal(bytes.subarray(at, at + SIGNAL)))
  }
  const proof = {
    pi_a: [c(0), c(1), '1'],
    pi_b: [
      [c(2), c(3)],
      [c(4), c(5)],
      ['1', '0'],
    ],
    pi_c: [c(6), c(7), '1'],
    protocol: 'groth16',
    curve: 'bls12381',
  } as const
  return { proof, publicSignals }
}

/** arkworks. It checks each proof against the key before returning it. */
export const arkworks =
  (rust: RustModule): Engine =>
  async (zkey) => {
    const attempt = <T>(code: ProverErrorCode, run: () => T): T => {
      try {
        return run()
      } catch (err) {
        throw refused(err, code)
      }
    }
    const key = attempt('key', () => new rust.Prover(zkey))
    return {
      prove: async (witness) => decodeProof(attempt('proof rejected', () => key.prove(witness))),
      free: () => key.free(),
    }
  }

async function proveAndCheck(zkey: Uint8Array, vkey: unknown, witness: Uint8Array) {
  const made = await groth16.prove(zkey, witness)
  const valid = await groth16.verify(vkey, made.publicSignals, made.proof)
  return valid ? made : undefined
}

/** snarkjs, with the same final check. */
export const snarkjs: Engine = async (zkey) => {
  const vkey = await zKey.exportVerificationKey(zkey).catch((err: unknown) => {
    throw refused(err, 'key')
  })
  return {
    async prove(witness) {
      const made = await proveAndCheck(zkey, vkey, witness).catch((err: unknown) => {
        throw refused(err, 'proof rejected')
      })
      if (!made) throw new ProverError('proof rejected')
      return made
    },
    free() {},
  }
}

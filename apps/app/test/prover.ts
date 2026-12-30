// SPDX-License-Identifier: GPL-3.0-or-later
// Real proofs for the tests. The Rust prover, built for this computer, makes one in about a second
// on one core. snarkjs needs several times that work, so it only fills in where there is no Rust.
// Whichever made a proof, snarkjs verifies it.
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { CircuitName, Proof, Prover } from '@galeon/wallet-core'
import { wtns } from 'snarkjs'
import { keyFile } from '../scripts/lib/keys.js'
import { nodeProver } from '../scripts/lib/prover.js'

const program = fileURLToPath(
  new URL('../../../packages/prover/rust/target/release/prove', import.meta.url)
)

/** A pipe can keep this process alive, or let it end. */
interface Held {
  ref(): void
  unref(): void
}
const held = (pipe: unknown) => pipe as Held

interface Waiting {
  resolve(proof: Proof): void
  reject(err: Error): void
}

/** One program for a circuit. It answers in order, and ends with this process. */
class Program {
  readonly #child: ChildProcessWithoutNullStreams
  readonly #waiting: Waiting[] = []

  constructor(circuit: CircuitName) {
    this.#child = spawn(program, [keyFile(`${circuit}.zkey`)])
    const { stdin, stdout, stderr } = this.#child
    createInterface({ input: stdout }).on('line', (line) => {
      const { error, ...proof } = JSON.parse(line)
      const next = this.#waiting.shift()
      if (error) next?.reject(new Error(error))
      else next?.resolve(proof as Proof)
    })
    let why = ''
    stderr.on('data', (text) => (why += text))
    const stop = () => this.#waiting.splice(0).forEach((x) => x.reject(new Error(`prove: ${why}`)))
    this.#child.on('close', stop).on('error', stop)
    stdin.on('error', stop)
    // Nothing here keeps the tests from ending.
    this.#child.unref()
    for (const pipe of [stdin, stdout, stderr]) held(pipe).unref()
  }

  prove(witness: Uint8Array): Promise<Proof> {
    const size = Buffer.alloc(4)
    size.writeUInt32LE(witness.length)
    const { stdin, stdout } = this.#child
    held(stdout).ref() // while someone waits
    return new Promise<Proof>((resolve, reject) => {
      this.#waiting.push({ resolve, reject })
      stdin.write(Buffer.concat([size, witness]))
    }).finally(() => void (this.#waiting.length || held(stdout).unref()))
  }
}

const programs = new Map<CircuitName, Program>()
const rustProver: Prover = {
  async prove(circuit, input) {
    const witness: { type: 'mem'; data?: Uint8Array } = { type: 'mem' }
    await wtns.calculate(input, keyFile(`${circuit}.wasm`), witness)
    if (!witness.data) throw new Error('no witness')
    const running = programs.get(circuit) ?? new Program(circuit)
    programs.set(circuit, running)
    return running.prove(witness.data)
  },
}

const built = existsSync(program)
// There, snarkjs would take most of the job's time without anyone noticing.
if (!built && process.env.CI) throw new Error('Run pnpm --filter @galeon/prover build:native')
export const prover: Prover = built ? rustProver : nodeProver

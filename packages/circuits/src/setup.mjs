// SPDX-License-Identifier: GPL-3.0-or-later
// A throwaway Groth16 setup on this computer: one phase 1 and one phase 2 contribution.
//
// Whoever runs it could forge proofs, so the keys are for test assets only. The secret values
// come from the operating system through node:crypto and exist only in this process's memory.
// Calling snarkjs as a library, instead of its command, keeps them out of the arguments.
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { curves, powersOfTau, zKey } from 'snarkjs'
import { CIRCOM_VERSION } from './circom.mjs'
import { buildCircuits } from './circuits.mjs'
import { describeFile, readJson } from './files.mjs'

export const PHASE1 = 'phase1.ptau'
/** Every file of a setup, by name. */
export const setupFiles = (names) => [
  PHASE1,
  ...names.flatMap((name) => ['r1cs', 'wasm', 'zkey', 'vkey.json'].map((x) => `${name}.${x}`)),
]

const secret = () => randomBytes(32).toString('hex')

/** The smallest phase 1 that fits every circuit: 2^power rows, as snarkjs counts them. */
export const powerFor = (circuits) =>
  Math.max(
    ...Object.values(circuits).map(
      ({ constraints, signals }) => Math.floor(Math.log2(constraints + signals.length)) + 1
    )
  )

async function phase1(folder, power) {
  const curve = await curves.getCurveFromName('bls12381')
  const [start, contributed] = ['start.part', 'contributed.part'].map((x) => join(folder, x))
  await powersOfTau.newAccumulator(curve, power, start)
  await powersOfTau.contribute(start, contributed, 'throwaway test setup', secret())
  await powersOfTau.preparePhase2(contributed, join(folder, PHASE1))
  rmSync(start)
  rmSync(contributed)
}

async function phase2(folder, name) {
  const base = join(folder, name)
  await zKey.newZKey(base + '.r1cs', join(folder, PHASE1), base + '.part')
  await zKey.contribute(base + '.part', base + '.zkey', 'throwaway test setup', secret())
  rmSync(base + '.part')
  const vkey = await zKey.exportVerificationKey(base + '.zkey')
  writeFileSync(base + '.vkey.json', JSON.stringify(vkey, null, 2) + '\n')
}

/** The tools and curve of every setup this version makes and checks. */
export const TOOLS = {
  circom: CIRCOM_VERSION,
  snarkjs: readJson(join(import.meta.dirname, '../package.json')).dependencies.snarkjs,
  curve: 'bls12381',
}

export function writeManifest(folder, circuits, run = null) {
  const names = Object.keys(circuits)
  const manifest = {
    warning: 'Throwaway test keys. Whoever made them could forge proofs. Test assets only.',
    run,
    ...TOOLS,
    phase1Power: powerFor(circuits),
    circuits,
    files: Object.fromEntries(setupFiles(names).map((x) => [x, describeFile(join(folder, x))])),
  }
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  return manifest
}

/** Builds the circuits and makes phase 1, phase 2, the keys and the manifest in `folder`. */
export async function makeSetup(folder, { names, run, log = () => {} } = {}) {
  mkdirSync(folder, { recursive: true })
  if (readdirSync(folder).length) throw new Error(`${folder} is not empty`)
  log('build the circuits')
  const circuits = await buildCircuits(folder, names)
  log(`phase 1 for 2^${powerFor(circuits)} rows (slow)`)
  await phase1(folder, powerFor(circuits))
  for (const name of Object.keys(circuits)) {
    log('phase 2 and keys for ' + name)
    await phase2(folder, name)
  }
  return writeManifest(folder, circuits, run)
}

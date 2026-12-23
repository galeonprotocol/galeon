// SPDX-License-Identifier: GPL-3.0-or-later
// Checks a set of setup files against the manifest and verification keys in `reference`.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { powersOfTau, zKey } from 'snarkjs'
import { CIRCUITS, buildCircuits } from './circuits.mjs'
import { committed, describeFile, readBytes, readJson, work } from './files.mjs'
import { PHASE1, TOOLS, powerFor, setupFiles } from './setup.mjs'

function must(condition, message) {
  if (!condition) throw new Error(message)
}
const same = (path, expected, what) => {
  must(existsSync(path), `${path}: missing`)
  must(isDeepStrictEqual(describeFile(path), expected), `${path}: does not match ${what}`)
}

async function checkKey(folder, reference, rebuilt, name) {
  const zkey = join(folder, name + '.zkey')
  const r1cs = join(rebuilt, name + '.r1cs')
  must(
    (await zKey.verifyFromR1cs(r1cs, join(folder, PHASE1), zkey)) === true,
    `${name}: the key does not come from this circuit and phase 1`
  )
  // This also refuses a key without a phase 2 contribution, which the line above accepts.
  const vkey = await zKey.exportVerificationKey(readBytes(zkey))
  must(
    isDeepStrictEqual(vkey, readJson(join(reference, name + '.vkey.json'))),
    `${name}: the verification key does not belong to the proving key`
  )
}

function checkFiles(folder, reference, manifest, names) {
  must(
    isDeepStrictEqual(Object.keys(manifest.files).sort(), setupFiles(names).sort()),
    'the manifest does not list exactly the setup files'
  )
  const extra = readdirSync(folder).filter((x) => x !== 'manifest.json' && !manifest.files[x])
  must(!extra.length, `${folder}: unexpected ${extra.join(', ')}`)
  for (const [name, expected] of Object.entries(manifest.files)) {
    same(join(folder, name), expected, 'the manifest')
    if (name.endsWith('.vkey.json')) same(join(reference, name), expected, 'the manifest')
  }
}

async function checkCircuits(rebuilt, manifest, names) {
  for (const [tool, version] of Object.entries(TOOLS)) {
    must(manifest[tool] === version, `the manifest names another ${tool}`)
  }
  const circuits = await buildCircuits(rebuilt, names)
  must(
    isDeepStrictEqual(circuits, manifest.circuits) && manifest.phase1Power === powerFor(circuits),
    'the manifest does not describe the rebuilt circuits'
  )
  for (const file of names.flatMap((name) => [name + '.r1cs', name + '.wasm'])) {
    same(join(rebuilt, file), manifest.files[file], 'the manifest after a rebuild')
  }
}

/** Stops with an error on the first mismatch. Returns the manifest when everything matches. */
export async function checkSetup(
  folder,
  { reference = committed, names = CIRCUITS, log = () => {} } = {}
) {
  const manifest = readJson(join(reference, 'manifest.json'))
  log('compare every file with the manifest')
  checkFiles(folder, reference, manifest, names)
  mkdirSync(work, { recursive: true })
  const rebuilt = mkdtempSync(join(work, 'rebuilt-'))
  try {
    log('rebuild the circuits from source')
    await checkCircuits(rebuilt, manifest, names)
    log('verify phase 1')
    must(
      (await powersOfTau.verify(readBytes(join(folder, PHASE1)))) === true,
      'phase 1 is not valid'
    )
    for (const name of names) {
      log('verify the key for ' + name)
      await checkKey(folder, reference, rebuilt, name)
    }
  } finally {
    rmSync(rebuilt, { recursive: true })
  }
  return manifest
}

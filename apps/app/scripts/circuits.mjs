// SPDX-License-Identifier: GPL-3.0-or-later
// Copies the circuits built by research/2027/bls12-381 to public/circuits, with a manifest of
// their hashes and verification keys. The keys are throwaway: whoever made them can forge
// proofs, so they are for the simulated vault only.
//   node scripts/circuits.mjs [folder]
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zKey } from 'snarkjs'

const root = join(import.meta.dirname, '..')
const from = process.argv[2] ?? join(root, '../../research/2027/bls12-381/.work')
const out = join(root, 'public/circuits')

function find(...names) {
  const path = names.map((name) => join(from, name)).find(existsSync)
  if (!path) throw new Error(`${names[0]} not found in ${from}. Run its "npm run build" first.`)
  return new Uint8Array(readFileSync(path))
}

mkdirSync(out, { recursive: true })
const manifest = {}
for (const name of ['deposit', 'transact_1x1']) {
  const files = {
    wasm: find(`${name}_js/${name}.wasm`, `${name}.wasm`),
    zkey: find(`${name}.groth16.zkey`, `${name}.zkey`),
  }
  manifest[name] = { vkey: await zKey.exportVerificationKey(files.zkey) }
  for (const [kind, bytes] of Object.entries(files)) {
    writeFileSync(join(out, `${name}.${kind}`), bytes)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    manifest[name][kind] = { url: `/circuits/${name}.${kind}`, sha256 }
  }
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log('circuits ready in', out)
process.exit(0) // snarkjs keeps its threads open

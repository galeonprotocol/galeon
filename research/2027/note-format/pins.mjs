// SPDX-License-Identifier: GPL-3.0-or-later
// Downloads the published Privacy Pools v2 circuit artifacts and checks every file.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hash } from './public.mjs'
import { check } from './field.mjs'

const base = 'https://github.com/0xbow-io/privacy-pools-v2-monorepo/releases/download/v1.0.0/'
const cache = new URL('.work/', import.meta.url)
// SHA-256 of the witness program, the proving key and the verification key.
const pins = {
  deposit: [
    '833e7b3c44a900a95496009a36284e11f57ba0385fab6b63f92075750817550a',
    'e6fb5283c7b7511b0422a773d9f054925969e47e8ddf55a6b38b590c951a73a4',
    '923f71ca381d6f8ee07c18807f738c4b2617494388efc4b1f914c3253f01da86',
  ],
  v2_1x1: [
    'bd13ab4130320f095cdee83b42e27877fc6c17f18be3fbdfc55436d33689d262',
    'e92ad88f417c034f073580658839b64fdd1ad3c89a86a9faa926728f80351121',
    '6541ab63bd3859452637989aabfc62949b94952bcdc9dd70ef1d38a4e838c155',
  ],
  v2_1x5: [
    'd18ce1511bc8a3e80229381e7b3b2f226106fc044579b2460a3bf2d4dcfe415e',
    'eeb45b1fd355d87a4975341b70982f993215370efec45c8b13bb065c6d9145c1',
    'd6cf1310f5de3c90735de976f3fe07f8e22d435043fe68aab80cef822b8f6b09',
  ],
  ragequit: [
    '95108046f922d9cb08a1d4e42c88708af03233551a5e13a7118d7a6eff5d31c4',
    '044abe871b1b79fecb6b4ca6128d08a142d7ce8665f439032953bae92f6ab076',
    'ea987f112952f0eda4acd5cfe76ea6a3e8114467b1159207b1aedd8b1c631913',
  ],
}
const names = (shape) => ['.wasm', '.zkey', '.vkey.json'].map((ext) => new URL(shape + ext, cache))

function load(shape) {
  return names(shape).map((file, i) => {
    const bytes = readFileSync(file)
    check(hash(bytes) === pins[shape][i], 'artifact mismatch ' + shape)
    return bytes
  })
}
function download(shape) {
  const up = shape.replace('v2_', 'transact_')
  const options = { maxBuffer: 128 << 20 }
  const url = base + 'circuit-' + up + '-v1.0.0.tar.gz'
  const input = execFileSync('curl', ['-fsSL', '--retry', '2', '--max-time', '180', url], options)
  const inside = [up + '_js/' + up + '.wasm', 'groth16_pkey.zkey', 'groth16_vkey.json']
  inside.forEach((file, i) => {
    const args = ['-xzOf', '-', './' + up + '/' + file]
    const bytes = execFileSync('tar', args, { ...options, input })
    check(hash(bytes) === pins[shape][i], 'download pin ' + shape)
    writeFileSync(names(shape)[i], bytes)
  })
}

mkdirSync(cache, { recursive: true })
for (const shape of Object.keys(pins)) {
  if (!names(shape).every((file) => existsSync(file))) download(shape)
}
export const proving = (shape) => load(shape).slice(0, 2)
export const vkeys = Object.fromEntries(
  Object.keys(pins).map((shape) => [shape, JSON.parse(load(shape)[2])])
)

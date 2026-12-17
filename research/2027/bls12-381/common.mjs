// SPDX-License-Identifier: GPL-3.0-or-later
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import bls from 'poseidon-bls12381'

export const here = fileURLToPath(new URL('.', import.meta.url))
export const work = here + '.work/'
export const shapes = ['deposit', 'transact_1x1', 'ragequit']
// Needed only by the note format check, so it gets Groth16 keys and no timings.
export const noteShapes = ['transact_1x5']
export const systems = ['groth16', 'plonk']
export const modulus =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n

// Poseidon over the BLS12-381 scalar field, for one to four inputs.
export const H = (...inputs) => {
  const values = inputs.map(BigInt)
  if (values.some((x) => x < 0n || x >= modulus)) throw new Error('noncanonical field')
  return bls['poseidon' + values.length](values)
}
export const noteTag = H(BigInt('0x' + Buffer.from('privacy_pools_note').toString('hex')))

export const run = (file, args, options = {}) =>
  execFileSync(file, args, { maxBuffer: 256 << 20, cwd: here, ...options })
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const json = (file) => JSON.parse(readFileSync(work + file, 'utf8'))
export const save = (file, value) =>
  writeFileSync(
    work + file,
    JSON.stringify(value, (_, x) => (typeof x === 'bigint' ? x.toString() : x))
  )

// Builds a file under a temporary name, so an interrupted run leaves nothing to reuse.
export async function once(name, make) {
  const file = work + name
  if (existsSync(file)) return
  rmSync(file + '.part', { force: true })
  await make(file + '.part')
  renameSync(file + '.part', file)
}
export function download(name, url, pin, range) {
  mkdirSync(work, { recursive: true })
  const file = work + name
  if (!existsSync(file)) {
    const args = ['-fsSL', '--retry', '2', '--max-time', '600', '-o', file + '.part', url]
    run('curl', range ? ['--range', range, ...args] : args)
    renameSync(file + '.part', file)
  }
  const found = sha256(readFileSync(file))
  if (found !== pin) throw new Error(`${name}: expected ${pin}, found ${found}`)
  return file
}

// SPDX-License-Identifier: GPL-3.0-or-later
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = join(import.meta.dirname, '..')
export const work = join(root, '.work')
/** The verification keys and the manifest, the only setup files in the repository. */
export const committed = join(root, 'keys')

export const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
/** For the snarkjs calls that leave the file open, which Node reports as an error, if they fail. */
export const readBytes = (path) => new Uint8Array(readFileSync(path))
export const describeFile = (path) => ({ sha256: sha256(path), size: statSync(path).size })

/** Downloads a file once and compares it with its pinned hash on every use. */
export function download(name, url, pin) {
  const path = join(work, 'downloads', name)
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    const part = `${path}.${process.pid}.part`
    execFileSync('curl', ['-fsSL', '--retry', '3', '--max-time', '600', '-o', part, url])
    renameSync(part, path)
  }
  const found = sha256(path)
  if (found !== pin) throw new Error(`${path}: expected SHA-256 ${pin}, found ${found}`)
  return path
}

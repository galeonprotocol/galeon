// SPDX-License-Identifier: GPL-3.0-or-later
// The circuit files and test keys of packages/circuits, the same that the vault verifies with.
// The proving keys are a download, so each one is compared with the hash in the repository.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const circuits = join(import.meta.dirname, '../../../../packages/circuits')
const read = (name: string) => JSON.parse(readFileSync(join(circuits, 'keys', name), 'utf8'))
const { files } = read('manifest.json') as { files: Record<string, { sha256: string }> }
const checked = new Set<string>()

/** SHA-256 the repository expects of a file such as `transact_1x1.zkey`. */
export function pinnedHash(name: string): string {
  if (!Object.hasOwn(files, name)) throw new Error(`packages/circuits has no ${name}`)
  return files[name].sha256
}

/** Where the file is, once its content matches its hash. */
export function keyFile(name: string, folder = join(circuits, '.work/keys')): string {
  const path = join(folder, name)
  if (checked.has(path)) return path
  const how = 'See "Download the other files" in packages/circuits/README.md.'
  if (!existsSync(path)) throw new Error(`${name} is missing. ${how}`)
  const found = createHash('sha256').update(readFileSync(path)).digest('hex')
  if (found !== pinnedHash(name)) throw new Error(`${name} is not the published file. ${how}`)
  checked.add(path)
  return path
}

/** The committed verification key of a circuit. */
export const verificationKey = (circuit: string): unknown => read(`${circuit}.vk.json`)

// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-004
//
// Writes the vault's ABI for the app and the relay. With --check, fails if the file is out of date.
// Both fail if an entry differs from abi/entries.txt, the reviewed list. Nothing writes that list: a
// person edits it, so a change to the ABI always shows up there as a readable line.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const root = new URL('..', import.meta.url)
const file = new URL('abi/GaleonVault.json', root)
const list = new URL('abi/entries.txt', root)
const check = process.argv[2] === '--check'

const field = ({ type, name, indexed, components }) => {
  const shown = components ? type.replace('tuple', `(${fields(components)})`) : type
  return [shown, indexed && 'indexed', name].filter(Boolean).join(' ')
}
const fields = (items) => items.map(field).join(', ')
const line = ({ type, name, inputs, outputs, stateMutability, anonymous }) =>
  [
    `${type} ${name}(${fields(inputs)})`,
    stateMutability,
    outputs?.length && `returns (${fields(outputs)})`,
    anonymous && 'anonymous',
  ]
    .filter(Boolean)
    .join(' ')

const abi = JSON.parse(
  execFileSync('forge', ['inspect', 'src/IGaleonVault.sol:IGaleonVault', 'abi', '--json'], {
    cwd: root,
    encoding: 'utf8',
  })
)

if (!check) {
  mkdirSync(new URL('.', file), { recursive: true })
  writeFileSync(file, JSON.stringify(abi, null, 2) + '\n')
  console.log('Exported ABI written:', abi.length, 'entries')
}

const reviewed = readFileSync(list, 'utf8').trimEnd().split('\n')
const actual = abi.map(line)
if (!isDeepStrictEqual(reviewed, actual)) {
  const removed = reviewed.filter((entry) => !actual.includes(entry)).map((entry) => '- ' + entry)
  const added = actual.filter((entry) => !reviewed.includes(entry)).map((entry) => '+ ' + entry)
  const changes = [...removed, ...added].join('\n') || 'Same entries, repeated or in another order'
  throw new Error('The ABI differs from the reviewed list, abi/entries.txt:\n' + changes)
}
if (check) {
  if (!isDeepStrictEqual(JSON.parse(readFileSync(file, 'utf8')), abi)) {
    throw new Error('The exported ABI is out of date. Run pnpm abi:export')
  }
  console.log('Exported ABI checked:', abi.length, 'entries')
}

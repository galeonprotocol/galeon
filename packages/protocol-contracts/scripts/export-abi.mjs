// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-004
//
// Writes the vault's ABI for the app and the relay, here and as a copy in packages/vault-abi. With
// --check, fails if the file is out of date, or if the copy is missing or differs from it by one byte.
// Both fail if an entry differs from abi/entries.txt, the reviewed list, or if the vault has a call that
// isn't there. Nothing writes that list: a
// person edits it, so a change to the ABI always shows up there as a readable line.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const root = new URL('..', import.meta.url)
const file = new URL('abi/GaleonVault.json', root)
const copy = new URL('../vault-abi/GaleonVault.json', root)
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

const inspect = (contract) =>
  JSON.parse(
    execFileSync('forge', ['inspect', `src/${contract}.sol:${contract}`, 'abi', '--json'], {
      cwd: root,
      encoding: 'utf8',
    })
  )
const abi = inspect('IGaleonVault')

if (!check) {
  for (const target of [file, copy]) {
    mkdirSync(new URL('.', target), { recursive: true })
    writeFileSync(target, JSON.stringify(abi, null, 2) + '\n')
  }
  console.log('Exported ABI and its copy written:', abi.length, 'entries')
}

const reviewed = readFileSync(list, 'utf8').trimEnd().split('\n')
const actual = abi.map(line)
if (!isDeepStrictEqual(reviewed, actual)) {
  const removed = reviewed.filter((entry) => !actual.includes(entry)).map((entry) => '- ' + entry)
  const added = actual.filter((entry) => !reviewed.includes(entry)).map((entry) => '+ ' + entry)
  const changes = [...removed, ...added].join('\n') || 'Same entries, repeated or in another order'
  throw new Error('The ABI differs from the reviewed list, abi/entries.txt:\n' + changes)
}

// The vault has exactly the entries of the interface, its constructor and two errors of its own, so
// it has no call that the reviewed list doesn't show. A read may be `pure` in the vault.
const EXTRA = ['error ReentrantCall()', 'error WrongSetting()']
const signature = (entry) =>
  line(entry)
    .replace(/ returns .*/, '')
    .replace(/ pure$/, ' view')
const deployed = inspect('GaleonVault')
  .filter(({ type }) => type !== 'constructor')
  .map(signature)
const expected = [...abi.map(signature), ...EXTRA]
if (!isDeepStrictEqual(deployed.sort(), expected.sort())) {
  const known = new Set(expected)
  const others = deployed.filter((entry) => !known.has(entry))
  throw new Error('The vault and its interface differ. Only in the vault: ' + others.join(', '))
}

if (check) {
  const bytes = readFileSync(file)
  if (!isDeepStrictEqual(JSON.parse(bytes.toString('utf8')), abi)) {
    throw new Error('The exported ABI is out of date. Run pnpm abi:export')
  }
  if (!existsSync(copy)) {
    throw new Error('packages/vault-abi/GaleonVault.json is missing. Run pnpm abi:export')
  }
  if (!readFileSync(copy).equals(bytes)) {
    throw new Error('packages/vault-abi/GaleonVault.json differs from abi/. Run pnpm abi:export')
  }
  console.log('Exported ABI and its copy checked:', abi.length, 'entries')
}

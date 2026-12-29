// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-004
//
// Writes the vault's ABI for the app and the relay, here and as a copy in packages/vault-abi. With
// --check, fails if the file is out of date, or if the copy is missing or differs from it by one byte.
//
// Both also compare three lists in abi/, which only people edit, so a change always shows up there as a
// readable line:
//
//   entries.txt        the exported ABI: what an app or the relay can use
//   other-entries.txt  everything else the two vaults have, such as the calls of the admins
//   storage.txt        where the vault keeps each variable. A later release may only add lines at the end
//                      of a group
//
//   node scripts/export-abi.mjs [--check] [--build <folder>]
//
// It builds in the usual folders unless --build names another one.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'

const root = new URL('..', import.meta.url)
const file = new URL('abi/GaleonVault.json', root)
const copy = new URL('../vault-abi/GaleonVault.json', root)
const { values } = parseArgs({
  options: { check: { type: 'boolean', default: false }, build: { type: 'string' } },
})
const { check } = values
const folder = values.build && resolve(values.build)
const places = folder ? ['--out', join(folder, 'out'), '--cache-path', join(folder, 'cache')] : []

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

const inspect = (source, contract, what) =>
  JSON.parse(
    execFileSync('forge', ['inspect', `src/${source}.sol:${contract}`, what, '--json', ...places], {
      cwd: root,
      encoding: 'utf8',
    })
  )

/** Fails with the lines that differ. */
function compare(what, name, actual) {
  const reviewed = readFileSync(new URL('abi/' + name, root), 'utf8')
    .trimEnd()
    .split('\n')
  if (isDeepStrictEqual(reviewed, actual)) return
  const removed = reviewed.filter((entry) => !actual.includes(entry)).map((entry) => '- ' + entry)
  const added = actual.filter((entry) => !reviewed.includes(entry)).map((entry) => '+ ' + entry)
  const changes = [...removed, ...added].join('\n') || 'Same lines, repeated or in another order'
  throw new Error(`${what} differs from the reviewed list, abi/${name}:\n${changes}`)
}

// The ABI of the vault with upgrades. The other vault lacks the reads and events of the second interface.
const abi = inspect('IGaleonVault', 'IUpgradeableGaleonVault', 'abi')

if (!check) {
  for (const target of [file, copy]) {
    mkdirSync(new URL('.', target), { recursive: true })
    writeFileSync(target, JSON.stringify(abi, null, 2) + '\n')
  }
  console.log('Exported ABI and its copy written:', abi.length, 'entries')
}
compare('The ABI', 'entries.txt', abi.map(line))

// Each vault has every entry of its interface. What else it has is in the second list, so neither has a
// call that no list shows. A read may be `pure` in the vault.
const signature = (entry) =>
  line(entry)
    .replace(/ returns .*/, '')
    .replace(/ pure$/, ' view')
const others = [
  ['FixedGaleonVault', inspect('IGaleonVault', 'IGaleonVault', 'abi')],
  ['UpgradeableGaleonVault', abi],
].flatMap(([contract, described]) => {
  const known = new Set(described.map(signature))
  const deployed = inspect(contract, contract, 'abi')
  const found = new Set(deployed.map(signature))
  const missing = [...known].filter((entry) => !found.has(entry))
  if (missing.length) throw new Error(`${contract} lacks: ${missing.join(', ')}`)
  const rest = deployed.filter((entry) => entry.type !== 'constructor')
  return [contract, ...rest.filter((entry) => !known.has(signature(entry))).map(line)]
})
compare('What else the vaults have', 'other-entries.txt', others)

/** Every stored variable: slot, byte offset, name and type. Then the fields of each struct. */
function storageOf(contract) {
  const { storage, types } = inspect(contract, contract, 'storageLayout')
  // A variable with a slot of its own (ERC-7201) has a far one, and a longer type.
  const slot = (value) => (BigInt(value) < 2n ** 64n ? value : '0x' + BigInt(value).toString(16))
  const type = (id) => (types[id] ?? types[id.split('::').at(-1)])?.label ?? id
  const row = (item) => `${slot(item.slot)} +${item.offset} ${item.label}: ${type(item.type)}`
  const structs = Object.values(types)
    .filter(({ members }) => members)
    .sort((a, b) => (a.label < b.label ? -1 : 1))
    .flatMap(({ label, members }) => [label, ...members.map((member) => '  ' + row(member))])
  return { variables: storage.map(row), structs }
}
const { variables, structs } = storageOf('UpgradeableGaleonVault')
compare('The storage', 'storage.txt', [...variables, ...structs])
const without = storageOf('FixedGaleonVault')
const shared = variables.filter((entry) => !entry.startsWith('0x'))
if (!isDeepStrictEqual(without.variables, shared)) {
  throw new Error('The vault without upgrades stores its variables in other places')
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
  console.log('Storage checked:', variables.length, 'variables')
}

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const output = process.argv[2] ?? 'docs'
const list = (...args) =>
  execFileSync('pnpm', ['list', ...args], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim()
const projects = JSON.parse(list('-r', '--depth', '-1', '--json')).sort((a, b) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0
)
const packages = new Map()
const components = []
const rows = []

function declaration(dir) {
  const file = join(dir, 'package.json')
  // Some optional binaries target other operating systems and have no local manifest.
  const value = existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).license
  const license = typeof value === 'string' && /^[\w .()+-]+$/.test(value) ? value : 'UNKNOWN'
  const flags = []
  if (/\bMIT\b/i.test(license)) flags.push('MIT')
  if (/\b[AL]?GPL\b/i.test(license)) flags.push('GPL-family')
  if (/^(UNKNOWN|UNLICENSED|SEE LICENSE)/i.test(license)) flags.push('unknown')
  return { license, flags }
}

if (!existsSync('node_modules/.modules.yaml')) throw new Error('Run pnpm install --frozen-lockfile')
for (const { name, path } of projects) {
  if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name)) throw new Error('Unexpected workspace name')
  const component = { component: name, ...declaration(path) }
  components.push(component)
  const used = new Set()
  for (const scope of ['prod', 'dev']) {
    // pnpm --dev alone omits optional binaries. Take the full tree minus production.
    const lines = list(
      '--filter',
      name,
      ...(scope === 'prod' ? ['--prod'] : []),
      '--depth',
      'Infinity',
      '--parseable',
      '--long'
    )
    for (const line of lines.split(/\r?\n/)) {
      if (!line) continue
      if (projects.some((project) => line.startsWith(project.path + ':'))) continue
      const separator = line.lastIndexOf(':')
      const dir = line.slice(0, separator)
      const id = line.slice(separator + 1)
      if (!/^(?:@[\w.-]+\/)?[\w.-]+@\d+[\w.+-]*$/.test(id)) throw new Error('Unexpected package ID')
      if (!packages.has(id)) packages.set(id, { id, ...declaration(dir), prod: [], dev: [] })
      const entry = packages.get(id)
      if (used.has(entry)) continue
      entry[scope].push(name)
      used.add(entry)
    }
  }
  const count = (flag) => [...used].filter((entry) => entry.flags.includes(flag)).length
  rows.push(
    `| \`${name}\` | ${component.license} | ${used.size} | ${count('MIT')} | ${count('GPL-family')} | ${count('unknown')} |`
  )
}

const artifacts = [
  {
    artifact: 'Mantle prototype proof files',
    status: 'experimental',
    license: 'UNKNOWN',
    flags: ['unknown'],
  },
  {
    artifact: 'Circuits',
    status: 'verify at selected revision',
    expected: 'GPL-3.0-or-later',
    license: 'UNKNOWN',
    flags: ['GPL-family', 'unknown'],
  },
  {
    artifact: 'SDK',
    status: 'verify if used',
    expected: 'MIT',
    license: 'UNKNOWN',
    flags: ['MIT', 'unknown'],
  },
  ...['Generated verifiers', 'Ceremony materials', 'Proving code', 'Proving artifacts'].map(
    (artifact) => ({
      artifact,
      status: 'pending review',
      license: 'UNKNOWN',
      flags: ['unknown'],
    })
  ),
]
const records = [
  ...components,
  ...[...packages.keys()].sort().map((id) => packages.get(id)),
  ...artifacts,
]
mkdirSync(output, { recursive: true })
writeFileSync(
  join(output, 'dependencies.jsonl'),
  records.map((row) => JSON.stringify(row)).join('\n') + '\n'
)
const summary = `# Dependency inventory

Run \`pnpm install --frozen-lockfile\` and \`pnpm inventory\` at the repository root.
[Machine-readable inventory](dependencies.jsonl) covers ${packages.size} external package versions.
Each record lists the declared license and flags. The \`prod\` array lists workspaces that use the
version directly or transitively in production. The \`dev\` array lists those using it only in
development. Linked workspaces have their own rows.

| Component | Declared | Versions | MIT | GPL family | Unknown |
| --- | --- | ---: | ---: | ---: | ---: |
${rows.join('\n')}

Flags can overlap. The GPL family includes LGPL and AGPL. Unknown covers missing declarations,
license file references and optional packages unavailable on this platform (${process.platform}/${process.arch}).
Separate artifact entries track experimental files and pending reviews. Circuit and SDK flags
include the expected licenses pending verification. This inventory records metadata only.
`
writeFileSync(
  join(output, 'dependencies.md'),
  execFileSync('pnpm', ['exec', 'prettier', '--parser', 'markdown'], { input: summary })
)

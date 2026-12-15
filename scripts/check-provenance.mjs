import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

export function checkProvenance(files, read) {
  const manifests = files.filter((file) => /^packages\/[^/]+\/package\.json$/.test(file))
  const marked = manifests.filter((file) => JSON.parse(read(file)).galeonCleanRoom === true)
  if (marked.length !== 1) throw new Error('Expected one clean-room workspace')
  const root = dirname(marked[0]) + '/'
  const records = read(root + 'PROVENANCE.md')
    .split('\n')
    .filter((line) => /^\|\s*P-\d+/.test(line))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim())
    )
  const sources = files.filter((file) => file.startsWith(root) && /\.(sol|yul)$/i.test(file))
  for (const file of sources) {
    const header = read(file).split('\n', 10).join('\n')
    const id = header.match(/^\s*(?:\/\/\/?|\*)\s*Provenance:\s*(P-\d+)\s*$/m)?.[1]
    const rows = records.filter((row) => row[0] === id)
    const [, path, author, date, refs] = rows[0] ?? []
    if (
      !id ||
      rows.length !== 1 ||
      path !== file.slice(root.length) ||
      !author ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !refs
    ) {
      throw new Error('Missing or invalid provenance for ' + file)
    }
  }
  return sources.length
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'packages'], {
    encoding: 'utf8',
  }).split('\0')
  console.log(
    'Authored contract files checked:',
    checkProvenance(files, (file) => {
      if (!lstatSync(file).isFile()) throw new Error('Expected a regular file: ' + file)
      return readFileSync(file, 'utf8')
    })
  )
}

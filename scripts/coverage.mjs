import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function coverageLine(name, { total: { lines } }) {
  const { covered, total, pct } = lines
  if (
    !Number.isInteger(total) ||
    total <= 0 ||
    !Number.isInteger(covered) ||
    covered < 0 ||
    covered > total ||
    !Number.isFinite(pct)
  ) {
    throw new Error('Missing or invalid coverage for ' + name)
  }
  return 'Line coverage for ' + name + ' — ' + covered + '/' + total + ' (' + pct + '%)'
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2]
  console.log(coverageLine(dir, JSON.parse(readFileSync(dir + '/coverage/coverage-summary.json'))))
}

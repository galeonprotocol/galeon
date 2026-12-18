import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const required = ['lint', 'typecheck', 'test-stealth', 'test-wallet-core', 'proofs']
const legacy = ['legacy-build', 'legacy-api', 'legacy-indexer', 'legacy-contracts']

export function checkGate(results, paths) {
  const shared =
    /^(?:scripts\/|apps\/(?:api|web|indexer)\/|packages\/(?:contracts|pool|config|stealth|types|eslint-config)\/|\.github\/(?:actions|workflows)\/)/
  const rootConfig = /^[^/]+\.(?:json|ya?ml|[cm]?js)$|^\.(?:nvmrc|npmrc|prettier.*)$/
  const affected = !paths.length || paths.some((path) => shared.test(path) || rootConfig.test(path))
  const jobs = new Set([...required, ...legacy, ...Object.keys(results)])
  const failures = []
  for (const job of jobs) {
    const result = results[job]?.result
    if (result === 'success') continue
    if (legacy.includes(job) && !affected && result === 'failure') {
      console.warn('Unrelated Mantle failure:', job)
    } else failures.push(job + ' (' + (result ?? 'missing') + ')')
  }
  if (failures.length) throw new Error('CI gate failed: ' + failures.join(', '))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Compare the actual merge result to the PR base, including deleted paths.
  // Pushes to main require every job.
  const { BASE_SHA, NEEDS, GITHUB_EVENT_NAME } = process.env
  const paths =
    GITHUB_EVENT_NAME === 'pull_request'
      ? execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', BASE_SHA, 'HEAD', '--'], {
          encoding: 'utf8',
        })
          .split('\0')
          .filter(Boolean)
      : []
  checkGate(JSON.parse(NEEDS), paths)
}

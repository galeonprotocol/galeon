import { pathToFileURL } from 'node:url'

const required = [
  'lint',
  'typecheck',
  'test-stealth',
  'test-wallet-core',
  'test-prover',
  'test-app',
  'test-circuits',
  'test-contracts',
  'test-relay',
  'test-history',
  'test-site',
  'proofs',
]

export function checkGate(results) {
  const jobs = new Set([...required, ...Object.keys(results)])
  const failures = []
  for (const job of jobs) {
    const result = results[job]?.result
    if (result !== 'success') failures.push(job + ' (' + (result ?? 'missing') + ')')
  }
  if (failures.length) throw new Error('CI gate failed: ' + failures.join(', '))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkGate(JSON.parse(process.env.NEEDS))
}

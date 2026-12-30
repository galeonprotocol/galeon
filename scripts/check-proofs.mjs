import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const gitPaths = (...args) =>
  execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean)

function read(path) {
  if (!lstatSync(path).isFile()) throw new Error('Expected a regular file: ' + path)
  return readFileSync(path)
}

// Scan application, test, deployment and contract code. Match names in imports,
// loader calls, aliases and paths such as mocks/Verifier and Verifier.fake.
export function checkVerifiers(paths, source) {
  for (const path of paths) {
    if (!/\.(?:[cm]?[jt]sx?|sol|yul|vy|rs|py|sh|go)$/i.test(path)) continue
    if (/^scripts\/(?:check-proofs|proofs\.test)\.mjs$/.test(path)) continue
    const suspect = /(?:mock|fake)s?[\w./-]*verifier|verifier[\w./-]*(?:mock|fake)/i
    const imported = /\b(?:import|export)\s+[^;'"]*verifier[^;'"]*\bfrom\s*['"][^'"]*(?:mock|fake)/i
    const loader =
      /(?:\b(?:do)?mock\s*\(\s*['"][^'"]*verifier|\bverifier\w*\s*\}?\s*=\s*(?:require|import)\s*\(\s*['"][^'"]*(?:mock|fake))/i
    // Foundry can fake any call, or change the code or storage at an address, without a contract
    // named like a mock. The quotes catch the same instructions sent as a signature or over RPC.
    const cheat = /\.sol$/i.test(path)
      ? /(?:\.\s*|['"])(?:mock(?:Calls?|CallRevert|Function)|etch|cloneAccount|copyStorage|loadAllocs)\b|['"](?:anvil|hardhat)_set|\bvm\s*\.\s*store\b|['"]store\(|\bdeployCodeTo\s*\(/i
      : null
    // Replacing a verifier's code over RPC.
    const swapped = /(?:\bsetCode\s*\(|\b(?:anvil|hardhat)_setCode\b)[^;)\]]*verif(?:ier|yProof)/i
    const code = source(path)
    const patterns = [suspect, imported, loader, cheat, swapped].filter(Boolean)
    if (suspect.test(path) || patterns.some((pattern) => pattern.test(code))) {
      throw new Error('Disallowed verifier reference: ' + path)
    }
  }
}

export function checkArtifacts(paths, manifest, digest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Expected a path to SHA-256 map')
  }
  const pending = new Set(Object.keys(manifest))
  for (const path of paths) {
    const served = /(?:^|\/)(?:public|static)\/(?:[^/]+\/)*(circuits|artifacts|proofs|keys)\//i
    const proof = /\.(wasm|zkey|vkey|r1cs|ptau|sym)$|(?:verification[_-]?key|vkey|\.vk)\.json$/i
    if (!served.test(path) && !proof.test(path)) continue
    if (!pending.delete(path)) throw new Error('Unexpected proof file: ' + path)
    const hash = manifest[path]
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || hash !== digest(path)) {
      throw new Error('SHA-256 mismatch: ' + path)
    }
  }
  if (pending.size) throw new Error('Missing proof file: ' + [...pending].join(', '))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = gitPaths('ls-files', '-z', '--cached', '--others', '--exclude-standard').filter(
    (path) => !/^packages\/0xbow(?:\/|$)/.test(path)
  )
  if (process.argv[2] === 'artifacts') {
    checkArtifacts(paths, JSON.parse(read('config/proof-artifacts.json')), (path) =>
      createHash('sha256').update(read(path)).digest('hex')
    )
    console.log('Proof artifact manifest checked')
  } else if (process.argv[2] === 'verifiers') {
    checkVerifiers(paths, (path) => read(path).toString('utf8'))
    console.log('Verifier references checked')
  } else throw new Error('Choose artifacts or verifiers')
}

// SPDX-License-Identifier: GPL-3.0-or-later
// The built package, bundled as an app would, and one circuit's files, on a local server.
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, relative, sep } from 'node:path'
import { zKey } from 'snarkjs'
import { build } from 'vite'

const root = join(import.meta.dirname, '../..')
const isolation = { 'document-isolation-policy': 'isolate-and-credentialless' }
const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' }
/** A browser that refuses storage, both to the page and to its worker. */
const blocked = `Object.defineProperty(globalThis, 'caches', { get() { throw new Error('blocked') } });`

export async function serveCircuit(
  name = 'steps',
  dir = undefined,
  threads = undefined,
  port = 0,
  given
) {
  const folder = dir ?? join(root, 'test/circuit/.work')
  if (name === 'steps') {
    copyFileSync(join(root, 'test/circuit/steps.wasm'), join(folder, 'steps.wasm'))
  }
  const read = (file) => readFileSync(join(folder, file))
  const steps = { secret: '123456789', amount: '1000', context: '42' }
  const values = given ?? (name === 'steps' ? steps : JSON.parse(read(`${name}.input.json`)))
  // As text, because it goes to the page as JSON.
  const input = JSON.parse(JSON.stringify(values, (_, x) => (typeof x === 'bigint' ? `${x}` : x)))

  const site = mkdtempSync(join(tmpdir(), 'prover-'))
  await build({
    root: import.meta.dirname,
    configFile: false,
    logLevel: 'error',
    worker: { format: 'es' },
    build: { outDir: site, target: 'es2022', emptyOutDir: true },
  })

  // snarkjs starts a thread for each core it sees, so the served code sees as many as asked for.
  const cores =
    threads &&
    `Object.defineProperty(navigator, 'hardwareConcurrency', { value: ${Number(threads)} });`
  // Every file the page may ask for, by address. Nothing else is served.
  const files = new Map([
    ['/', join(site, 'index.html')],
    ['/plain', join(site, 'index.html')],
    ['/measure', join(site, 'index.html')],
    ['/between', join(site, 'index.html')],
    [`/circuit/${name}.wasm`, join(folder, `${name}.wasm`)],
    [`/circuit/${name}.zkey`, join(folder, `${name}.zkey`)],
  ])
  const addFolder = (prefix, from) => {
    for (const entry of readdirSync(from, { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath, entry.name)
      if (entry.isFile()) files.set(prefix + relative(from, path).split(sep).join('/'), path)
    }
  }
  addFolder('/', site)
  addFolder('/arkworks/', join(root, 'wasm/threads'))

  const setup = { storage: true, seen: [] }
  const server = createServer(async (req, res) => {
    // Only measure.mjs has these.
    if (req.url === '/next' && setup.next) return res.end(JSON.stringify(setup.next() ?? null))
    if (req.url === '/result' && setup.result) {
      setup.result(JSON.parse(Buffer.concat(await req.toArray())))
      return res.end()
    }
    const path = files.get(req.url)
    if (!path) return res.writeHead(404).end()
    if (req.url.startsWith('/circuit/')) setup.seen.push(req.url)
    const type = types[extname(path)] ?? 'application/octet-stream'
    const own = path.startsWith(site) && type === 'text/javascript'
    res.writeHead(200, {
      ...{ 'content-type': type, 'cache-control': 'no-store' },
      ...(req.url === '/plain' ? {} : isolation),
    })
    const before = (cores ?? '') + (setup.storage ? '' : blocked)
    res.end(own ? before + readFileSync(path) : readFileSync(path))
  })
  await new Promise((done) => server.listen(port, '127.0.0.1', done))

  const pin = (file) => ({
    url: `/circuit/${file}`,
    sha256: createHash('sha256').update(read(file)).digest('hex'),
  })
  const circuit = name === 'steps' ? 'deposit' : name
  return {
    ...{ setup, circuit, input },
    vkey: await zKey.exportVerificationKey(new Uint8Array(read(`${name}.zkey`))),
    base: `http://localhost:${server.address().port}`,
    artifacts: { [circuit]: { wasm: pin(`${name}.wasm`), zkey: pin(`${name}.zkey`) } },
    arkworksUrl: '/arkworks/prover.js',
    close() {
      server.close()
      rmSync(site, { recursive: true })
    },
  }
}

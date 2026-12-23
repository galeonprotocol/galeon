// SPDX-License-Identifier: GPL-3.0-or-later
// A static, client-only app. Needs `circuits` and the prover's `build:wasm` first.
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ViteDevServer, defineConfig } from 'vite'
import { vaultBinding } from './src/chain/abi.ts'
import { NETWORK_FIELDS, parseNetwork } from './src/chain/network.ts'
import { texts } from './src/ui/texts.ts'

const here = (path: string) => join(import.meta.dirname, path)

function required(path: string, how: string): string {
  if (!existsSync(here(path))) throw new Error(`${path} is missing. Run ${how} first.`)
  return here(path)
}

// The prover's threads need an isolated page. This header isolates it without asking anything
// of other sites. Browsers that don't know it use the slower prover.
const headers = { 'Document-Isolation-Policy': 'isolate-and-credentialless' }

/** With a network.json the app talks to that vault. Without one, the vault is simulated. */
function networkFile(): string {
  if (!existsSync(here('network.json'))) return 'null'
  if (!vaultBinding) throw new Error('network.json needs the contract ABI (src/chain/abi.ts)')
  const file = JSON.parse(readFileSync(here('network.json'), 'utf8'))
  parseNetwork(file)
  return JSON.stringify(file, NETWORK_FIELDS)
}

/** What shows while the script loads, from the same file as every other text. */
const firstTexts = (network: string) => ({
  name: 'first-texts',
  transformIndexHtml: (html: string) =>
    html
      .replaceAll('%SIMULATED%', network === 'null' ? texts.simulated : texts.testNetwork)
      .replaceAll('%LOADING%', texts.loading),
})

/** Serves the list that `organisation approve` writes, as it is at each request. */
const serveApprovals = (server: Pick<ViteDevServer, 'middlewares'>): void => {
  server.middlewares.use('/approvals.json', (_, res) => {
    const file = here('approvals.json')
    res.setHeader('content-type', 'application/json')
    res.end(existsSync(file) ? readFileSync(file) : '{"leaves":[]}')
  })
}
const approvals = {
  name: 'approvals',
  configureServer: serveApprovals,
  configurePreviewServer: serveApprovals,
}

export default defineConfig(({ isPreview }) => {
  const server = { host: '127.0.0.1', port: 4173, strictPort: true, headers }
  if (isPreview) return { preview: server, plugins: [approvals] }
  const circuits = required('public/circuits/manifest.json', 'pnpm --filter @galeon/app circuits')
  const wasm = required('../../packages/prover/wasm/threads', '@galeon/prover build:wasm')
  // Bundlers break the prover's threads, so its files are served as they are.
  cpSync(wasm, here('public/arkworks'), { recursive: true })
  const network = networkFile()
  return {
    server,
    plugins: [firstTexts(network), approvals],
    define: { __CIRCUITS__: readFileSync(circuits, 'utf8'), __NETWORK__: network },
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    worker: { format: 'es' },
    build: { target: 'es2022' },
  }
})

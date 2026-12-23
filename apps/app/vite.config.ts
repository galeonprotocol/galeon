// SPDX-License-Identifier: GPL-3.0-or-later
// A static, client-only app. Needs `circuits` and the prover's `build:wasm` first.
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vite'
import { texts } from './src/ui/texts.ts'

const here = (path: string) => join(import.meta.dirname, path)

function required(path: string, how: string): string {
  if (!existsSync(here(path))) throw new Error(`${path} is missing. Run ${how} first.`)
  return here(path)
}

// The prover's threads need an isolated page. This header isolates it without asking anything
// of other sites. Browsers that don't know it use the slower prover.
const headers = { 'Document-Isolation-Policy': 'isolate-and-credentialless' }

/** What shows while the script loads, from the same file as every other text. */
const firstTexts = {
  name: 'first-texts',
  transformIndexHtml: (html: string) =>
    html.replaceAll('%SIMULATED%', texts.simulated).replaceAll('%LOADING%', texts.loading),
}

export default defineConfig(({ isPreview }) => {
  const server = { host: '127.0.0.1', port: 4173, strictPort: true, headers }
  if (isPreview) return { preview: server }
  const circuits = required('public/circuits/manifest.json', 'pnpm --filter @galeon/app circuits')
  const wasm = required('../../packages/prover/wasm/threads', '@galeon/prover build:wasm')
  // Bundlers break the prover's threads, so its files are served as they are.
  cpSync(wasm, here('public/arkworks'), { recursive: true })
  return {
    server,
    plugins: [firstTexts],
    define: { __CIRCUITS__: readFileSync(circuits, 'utf8') },
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    worker: { format: 'es' },
    build: { target: 'es2022' },
  }
})

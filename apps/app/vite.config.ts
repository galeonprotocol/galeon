// SPDX-License-Identifier: GPL-3.0-or-later
// A static, client-only app. Needs the published test keys of packages/circuits and the prover's
// `build:wasm` first.
import { cpSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { type ViteDevServer, defineConfig } from 'vite'
import { keyFile, pinnedHash } from './scripts/lib/keys.ts'
import { needsVault, onlyAppCode } from './scripts/lib/published-build.ts'
import { deployment } from './src/chain/deployment.ts'
import { LANGUAGES, pickLanguage } from './src/ui/texts/index.ts'

const here = (path: string) => join(import.meta.dirname, path)

function required(path: string, how: string): string {
  if (!existsSync(here(path))) throw new Error(`${path} is missing. Run ${how} first.`)
  return here(path)
}

// The prover's threads need an isolated page. This header isolates it without asking anything
// of other sites. Browsers that don't know it use the slower prover.
const headers = { 'Document-Isolation-Policy': 'isolate-and-credentialless' }

/**
 * Copies the files of both ways out to where the app is served from, and returns their hashes for
 * the app's code. New keys get a new address, so no browser cache can hand out old ones.
 */
function circuitFiles() {
  const folderOf = (circuit: string) => pinnedHash(`${circuit}.zkey`).slice(0, 12)
  const circuits = ['transact_1x1', 'ragequit'] as const
  const kept = existsSync(here('public/circuits')) ? readdirSync(here('public/circuits')) : []
  for (const old of kept.filter((name) => !circuits.some((c) => folderOf(c) === name))) {
    rmSync(here(`public/circuits/${old}`), { recursive: true })
  }
  const file = (circuit: string, name: string) => {
    const path = `circuits/${folderOf(circuit)}/${name}`
    cpSync(keyFile(name), here(`public/${path}`))
    return { url: `/${path}`, sha256: pinnedHash(name) }
  }
  const files = (c: string) => ({ wasm: file(c, `${c}.wasm`), zkey: file(c, `${c}.zkey`) })
  return Object.fromEntries(circuits.map((c) => [c, files(c)]))
}

/** What shows while the script loads, in the language of the device. */
const firstTexts = {
  name: 'first-texts',
  transformIndexHtml(html: string) {
    const blocks = Object.entries(LANGUAGES).map(([language, texts]) => {
      return `<div class="opening" lang="${language}"><p class="notice">${texts.testNetwork}</p><p>${texts.loading}</p><progress aria-label="${texts.loading}"></progress></div>`
    })
    return html
      .replace('<!-- first texts -->', blocks.join(''))
      .replace('<!-- language -->', languageScript)
  },
}
const languageScript = `<script>document.documentElement.lang = (${pickLanguage.toString()})(navigator.languages)</script>`

/**
 * Switzer sets the titles and digits when its files are there (`pnpm --filter @galeon/app fonts`). Its license
 * keeps them out of this repository, so without them the open font sets everything.
 */
const switzer = (weight: number) => `/fonts/switzer-${weight}.woff2`
const face = (family: string, weight: number, file: string, more = '') =>
  `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;src:url(${file}) format("woff2")${more}}`
/** The digits of amounts in running text. Atkinson's slashed zero stays in the addresses. */
const DIGITS = ';unicode-range:U+30-39'
const titleFont = {
  name: 'title-font',
  transformIndexHtml() {
    const missing = [300, 400, 500].some((weight) => !existsSync(here(`public${switzer(weight)}`)))
    if (missing) return []
    console.warn('This build has Switzer in it. Its license allows that only on our own site.')
    const faces = [
      face('Switzer', 300, switzer(300)),
      face('Switzer', 400, switzer(400)),
      face('Switzer Digits', 400, switzer(400), DIGITS),
      face('Switzer Digits', 600, switzer(500), DIGITS),
    ]
    return [{ tag: 'style', children: faces.join(''), injectTo: 'head' as const }]
  },
}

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

export default defineConfig(({ isPreview, mode }) => {
  const server = { host: '127.0.0.1', port: 4173, strictPort: true, headers }
  if (isPreview) return { preview: server, plugins: [approvals] }
  const wasm = required('../../packages/prover/wasm/threads', '@galeon/prover build:wasm')
  // Bundlers break the prover's threads, so its files are served as they are.
  cpSync(wasm, here('public/arkworks'), { recursive: true })
  // The browser test brings its own vault. Everything else needs the real one.
  const published = mode !== 'browser-test'
  const checks = published ? [needsVault(deployment), onlyAppCode(here('.'), here('public'))] : []
  return {
    server,
    plugins: [...checks, firstTexts, titleFont, approvals],
    define: { __CIRCUIT_FILES__: JSON.stringify(circuitFiles()) },
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    worker: { format: 'es', plugins: () => (published ? [onlyAppCode(here('.'))] : []) },
    build: { target: 'es2022' },
  }
})

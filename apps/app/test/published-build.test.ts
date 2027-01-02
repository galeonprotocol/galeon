// SPDX-License-Identifier: GPL-3.0-or-later
// The app that goes online has a real vault and nothing that stands in for one.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type Plugin, type PluginOption, build, loadConfigFromFile } from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import { copyProver, needsVault, onlyAppCode, strangersIn } from '../scripts/lib/published-build.js'
import type { Deployment } from '../src/chain/deployment.js'
import { galeonVault } from '../src/chain/galeon-vault.js'
import { testDeployment } from './browser/deployment.js'

const app = join(import.meta.dirname, '..')
const outDir = mkdtempSync(join(tmpdir(), 'published-'))
afterAll(() => rmSync(outDir, { recursive: true, force: true }))

/** Adds a line to the app's own `main.tsx`, as someone could by mistake. */
const withLine = (line: string): Plugin => ({
  name: 'with-line',
  enforce: 'pre',
  transform: (code, id) => (id.endsWith('/src/main.tsx') ? `${line}\n${code}` : undefined),
})
const attempt = (...plugins: Plugin[]) =>
  build({
    root: app,
    mode: 'browser-test',
    logLevel: 'silent',
    plugins: [...plugins, onlyAppCode(app)],
    build: { outDir, emptyOutDir: true, copyPublicDir: false },
  })

describe('the published build', () => {
  it('checks for a vault and for code that is not the app, in its workers too', async () => {
    const env = { command: 'build', mode: 'production' } as const
    const { config } = (await loadConfigFromFile(env, join(app, 'vite.config.ts'), app))!
    const names = (plugins: PluginOption[] = []) => plugins.map((p) => (p as Plugin).name)
    expect(names(config.plugins)).toEqual(expect.arrayContaining(['needs-vault', 'only-app-code']))
    expect(names(config.worker?.plugins?.())).toContain('only-app-code')
  })

  it('stops while there is no vault', async () => {
    const run = build({
      root: app,
      mode: 'browser-test',
      logLevel: 'silent',
      plugins: [needsVault(undefined)],
      build: { outDir, emptyOutDir: true, copyPublicDir: false },
    })
    await expect(run).rejects.toThrow('There is no vault to talk to')
  })

  it('stops when a field of the vault is not valid', () => {
    const start = (network: object) => {
      const deployment = { network, binding: galeonVault } as Deployment
      const { buildStart } = needsVault(deployment)
      return () => (buildStart as () => void)()
    }
    expect(start({})).toThrow('The field "chain"')
    expect(start({ ...testDeployment.network, chain: 1 })).toThrow('The field "chain"')
    expect(start(testDeployment.network)).not.toThrow()
  })

  it('accepts the app as it is', async () => {
    await expect(attempt()).resolves.toBeDefined()
    // With the encoding of the vault, which only a filled deployment.ts uses.
    const line = `import { galeonVault } from './chain/galeon-vault.js'; globalThis.x = galeonVault`
    await expect(attempt(withLine(line))).resolves.toBeDefined()
  })

  it('stops when a stand-in gets in, wherever it comes from', async () => {
    const strangers = [
      ['test/double/simulated-vault.ts', 'SimulatedVault'],
      ['scripts/lib/organisation.ts', 'Organisation'],
    ]
    for (const [file, name] of strangers) {
      const line = `import { ${name} } from '../${file}'; globalThis.x = ${name}`
      await expect(attempt(withLine(line))).rejects.toThrow(file)
    }
    const address = `new URL('../test/double/simulated-vault.ts', import.meta.url).href`
    await expect(attempt(withLine(`globalThis.x = ${address}`))).rejects.toThrow(
      'test/double/simulated-vault.ts'
    )
    const late = `globalThis.x = import('../test/double/connection.ts')`
    await expect(attempt(withLine(late))).rejects.toThrow('test/double/connection.ts')
  })

  it('stops when a stand-in was put in src', async () => {
    const id = join(app, 'src/vault/simulated-vault.ts')
    const inSrc: Plugin = {
      name: 'in-src',
      enforce: 'pre',
      resolveId: (source) => (source === 'in-src' ? id : undefined),
      load: (x) => (x === id ? 'export const vault = globalThis.y' : undefined),
    }
    const line = `import { vault } from 'in-src'; globalThis.x = vault`
    await expect(attempt(withLine(line), inSrc)).rejects.toThrow('simulated-vault.ts')
  })

  it('finds what does not belong among the files served as they are', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'public-'))
    const put = (path: string) => {
      mkdirSync(join(folder, path, '..'), { recursive: true })
      writeFileSync(join(folder, path), '')
    }
    const circuit = 'circuits/5d879f445935'
    for (const path of [
      'arkworks/prover.js',
      'arkworks/prover_bg.wasm',
      'arkworks/snippets/wasm-bindgen-rayon-38edf6e439f6d70d/src/workerHelpers.js',
      `${circuit}/transact_1x1.zkey`,
      `${circuit}/ragequit.wasm`,
      'fonts/switzer-300.woff2',
    ])
      put(path)
    expect(strangersIn(folder)).toEqual([])
    const strangers = [
      ...['demo/vault.js', 'circuits/manifest.json', `${circuit}/deposit.zkey`],
      ...['arkworks/old.js', 'arkworks/snippets/notes.txt', 'arkworks/prover.d.ts'],
    ]
    strangers.forEach(put)
    expect(strangersIn(folder).sort()).toEqual(strangers.sort())
    const { generateBundle } = onlyAppCode(app, folder)
    expect(() => (generateBundle as (o: object, b: object) => void)({}, {})).toThrow(
      'demo/vault.js'
    )
    rmSync(folder, { recursive: true })
    expect(strangersIn(folder)).toEqual([])
  })

  it("serves the prover's three files, and nothing left from before", () => {
    const [built, folder] = [join(outDir, 'wasm'), join(outDir, 'arkworks')]
    const put = (root: string, path: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), path)
    }
    const helper = 'snippets/wasm-bindgen-rayon-38edf6e439f6d70d/src/workerHelpers.js'
    for (const path of ['prover.js', 'prover_bg.wasm', 'prover.d.ts', helper]) put(built, path)
    put(folder, 'left-over.js')
    copyProver(built, folder)
    const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((x) =>
      /\.\w+$/.test(x)
    )
    expect(files.sort()).toEqual(['prover.js', 'prover_bg.wasm', helper])
    put(built, 'stray.js')
    expect(() => copyProver(built, folder)).toThrow('stray.js')
    rmSync(join(built, 'stray.js'))
    rmSync(join(built, helper))
    expect(() => copyProver(built, folder)).toThrow('three files')
  })
})

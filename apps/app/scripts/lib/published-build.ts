// SPDX-License-Identifier: GPL-3.0-or-later
// What the published build needs, and what must never be in it.
import { existsSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import type { Plugin } from 'vite'
import { type Deployment, deployed } from '../../src/chain/deployment.ts'

/** Stops the build, or the development server, when there is no vault to talk to. */
export const needsVault = (deployment: Deployment | undefined): Plugin => ({
  name: 'needs-vault',
  buildStart() {
    deployed(deployment)
  },
})

/** Names of code that stands in for something real. None of it belongs in `src`. */
const STAND_IN = /(^|[/.-])(simulated|demo|mock|fake|stub)([/.-]|$)|double[/.]/i
/** The files served as they are: the prover, the circuits of the two ways out and the title font. */
const PUBLIC =
  /^(arkworks\/.+|circuits\/[0-9a-f]{12}\/(transact_1x1|ragequit)\.(wasm|zkey)|fonts\/switzer-\d+\.woff2)$/

const slashes = (path: string) => path.split(sep).join('/')

/** Whether a file the bundler used belongs to the app or to a package it depends on. */
function isAppCode(app: string, id: string): boolean {
  // Helpers the bundler adds have no file, nor do Node's modules in a browser.
  if (id.startsWith('\0') || id.startsWith('__vite-browser-external')) return true
  if (id.includes('/node_modules/')) return true
  const path = slashes(relative(app, resolve(app, id.replace(/[?#].*$/, ''))))
  if (path === 'index.html') return true
  if (/^\.\.\/\.\.\/packages\/(wallet-core|prover)\/dist\//.test(path)) return true
  if (path === '../../packages/vault-abi/GaleonVault.json') return true
  return path.startsWith('src/') && !STAND_IN.test(path)
}

/** What is in the folder of files served as they are, and shouldn't be. */
export function strangersIn(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => slashes(relative(folder, join(entry.parentPath, entry.name))))
    .filter((path) => !PUBLIC.test(path))
}

/**
 * Stops the build if a file outside the app's own code ends up in it, such as the vault double of
 * the tests. It looks at what is in the output: the code, the files it refers to and the ones that
 * are copied. Imports that the bundler removed don't count.
 */
export function onlyAppCode(app: string, publicFolder?: string): Plugin {
  return {
    name: 'only-app-code',
    generateBundle(_, bundle) {
      const used = Object.values(bundle).flatMap((x) =>
        x.type === 'chunk' ? x.moduleIds : x.originalFileNames
      )
      const strangers = [
        ...used.filter((id) => !isAppCode(app, id)).map((id) => relative(app, resolve(app, id))),
        ...(publicFolder ? strangersIn(publicFolder).map((path) => `public/${path}`) : []),
      ]
      if (strangers.length) {
        throw new Error(`Not the app's own code, so it can't be published: ${strangers.join(', ')}`)
      }
    },
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// The two folders that go to the host as they are: the app, and the list of approvals. Each has a
// `vercel.json` with its headers, and nothing is built there.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Headers = Readonly<Record<string, string>>

/**
 * The prover's threads need an isolated page. This header isolates it without asking anything of
 * other sites. Browsers that don't know it use the slower prover.
 */
export const ISOLATION = { 'Document-Isolation-Policy': 'isolate-and-credentialless' } as const

const FOREVER = { 'Cache-Control': 'public, max-age=31536000, immutable' }

/** What every file of the app is served with. The browser test runs with these too. */
export const APP_HEADERS = {
  ...ISOLATION,
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
} as const

/** Names in these folders change with their content. Every other file is asked for again. */
const APP: readonly (readonly [source: string, headers: Headers])[] = [
  ['/(.*)', APP_HEADERS],
  ['/assets/(.*)', FOREVER],
  ['/circuits/(.*)', FOREVER],
]

/** The app reads the list from another address. It is public, so any site may read it. */
const APPROVALS: typeof APP = [
  [
    '/(.*)',
    {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  ],
]

const vercelJson = (rules: typeof APP) => ({
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: null,
  headers: rules.map(([source, headers]) => ({
    source,
    headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
  })),
})

/** Empties the folder, except for the host's own link to its project, and adds the headers. */
function start(folder: string, rules: typeof APP): void {
  mkdirSync(folder, { recursive: true })
  for (const name of readdirSync(folder).filter((x) => x !== '.vercel')) {
    rmSync(join(folder, name), { recursive: true })
  }
  writeFileSync(join(folder, 'vercel.json'), JSON.stringify(vercelJson(rules), null, 2) + '\n')
}

/** Puts the built app in `folder`. */
export function appFolder(built: string, folder: string): void {
  if (!existsSync(join(built, 'index.html'))) throw new Error('The app is not built.')
  start(folder, APP)
  cpSync(built, folder, { recursive: true })
}

/** Puts the list of approvals in `folder`, as `approvals.json`. */
export function approvalsFolder(list: string, folder: string): void {
  start(folder, APPROVALS)
  writeFileSync(join(folder, 'approvals.json'), list)
}

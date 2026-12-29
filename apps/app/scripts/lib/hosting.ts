// SPDX-License-Identifier: GPL-3.0-or-later
// The folder that goes to the host as it is: the built app and the list of approvals. It has a
// `vercel.json` with the headers, and nothing is built there.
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

/** Where the app finds the approvals: `approvalsUrl` is this path. */
export const APPROVALS_PATH = '/approvals.json'

/**
 * Names in the two folders change with their content. Every other file is asked for again, and the
 * approvals are never kept.
 */
const RULES: readonly (readonly [source: string, headers: Headers])[] = [
  ['/(.*)', APP_HEADERS],
  ['/assets/(.*)', FOREVER],
  ['/circuits/(.*)', FOREVER],
  [APPROVALS_PATH, { 'Cache-Control': 'no-store' }],
]

const vercelJson = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: null,
  headers: RULES.map(([source, headers]) => ({
    source,
    headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
  })),
}

/** Puts the built app and the approvals in `folder`, and keeps the host's link to its project. */
export function appFolder(built: string, approvals: string, folder: string): void {
  if (!existsSync(join(built, 'index.html'))) throw new Error('The app is not built.')
  mkdirSync(folder, { recursive: true })
  for (const name of readdirSync(folder).filter((x) => x !== '.vercel')) {
    rmSync(join(folder, name), { recursive: true })
  }
  cpSync(built, folder, { recursive: true })
  writeFileSync(join(folder, 'vercel.json'), JSON.stringify(vercelJson, null, 2) + '\n')
  updateApprovals(approvals, folder)
}

/** Replaces only the approvals, so publishing them can't change the app. */
export function updateApprovals(approvals: string, folder: string): void {
  if (!existsSync(join(folder, 'index.html'))) throw new Error('Run `host:app` first.')
  writeFileSync(join(folder, APPROVALS_PATH), approvals)
}

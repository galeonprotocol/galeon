// SPDX-License-Identifier: GPL-3.0-or-later
// The folders that go to the host, and the headers they ask for.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { approvalsJson } from '../scripts/lib/commands.js'
import { appFolder, approvalsFolder } from '../scripts/lib/hosting.js'
import { httpApprovals } from '../src/chain/approvals.js'

const root = mkdtempSync(join(tmpdir(), 'hosting-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

interface Rule {
  readonly source: string
  readonly headers: readonly { readonly key: string; readonly value: string }[]
}

/** The headers the host adds to a path. When two rules match, the later one wins. */
function headersOf(folder: string, path: string): Record<string, string> {
  const { headers } = JSON.parse(readFileSync(join(folder, 'vercel.json'), 'utf8')) as {
    headers: Rule[]
  }
  const matching = headers.filter((rule) => new RegExp(`^${rule.source}$`).test(path))
  return Object.fromEntries(matching.flatMap((r) => r.headers.map((h) => [h.key, h.value])))
}

describe('the folder of the app', () => {
  const built = join(root, 'dist')
  const folder = join(root, 'app')

  it('stops when the app is not built', () => {
    expect(() => appFolder(built, folder)).toThrow('not built')
    expect(existsSync(folder)).toBe(false)
  })

  it('has the build and nothing left from before, and keeps the link to the project', () => {
    mkdirSync(join(built, 'assets'), { recursive: true })
    writeFileSync(join(built, 'index.html'), 'new')
    writeFileSync(join(built, 'assets/main-1.js'), '')
    mkdirSync(join(folder, '.vercel'), { recursive: true })
    writeFileSync(join(folder, '.vercel/project.json'), 'link')
    writeFileSync(join(folder, 'old.js'), '')
    appFolder(built, folder)
    expect(readFileSync(join(folder, 'index.html'), 'utf8')).toBe('new')
    expect(existsSync(join(folder, 'assets/main-1.js'))).toBe(true)
    expect(existsSync(join(folder, 'old.js'))).toBe(false)
    expect(readFileSync(join(folder, '.vercel/project.json'), 'utf8')).toBe('link')
  })

  it('isolates every file, so the prover gets its threads', () => {
    for (const path of ['/', '/index.html', '/assets/main-1.js', '/arkworks/a.wasm']) {
      expect(headersOf(folder, path)['Document-Isolation-Policy']).toBe(
        'isolate-and-credentialless'
      )
    }
  })

  it('keeps for good only the files whose name changes with their content', () => {
    const cache = (path: string) => headersOf(folder, path)['Cache-Control']
    expect(cache('/assets/main-1.js')).toContain('immutable')
    expect(cache('/circuits/5d879f445935/transact_1x1.zkey')).toContain('immutable')
    for (const path of ['/', '/index.html', '/arkworks/a.wasm', '/fonts/switzer-300.woff2']) {
      expect(cache(path)).toBeUndefined()
    }
  })
})

describe('the folder of the approvals', () => {
  it('has a list the app reads from another address, never an old copy', async () => {
    const folder = join(root, 'approvals')
    approvalsFolder(approvalsJson([5n, 7n]), folder)
    const body = readFileSync(join(folder, 'approvals.json'), 'utf8')
    const served = () => Promise.resolve(new Response(body))
    expect(await httpApprovals('https://list.example', served)()).toEqual([5n, 7n])
    expect(headersOf(folder, '/approvals.json')).toMatchObject({
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    })
  })
})

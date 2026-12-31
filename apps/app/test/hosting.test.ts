// SPDX-License-Identifier: GPL-3.0-or-later
// The folder that goes to the host, and the headers it asks for.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { approvalsJson } from '../scripts/lib/commands.js'
import { APPROVALS_PATH, appFolder, updateApprovals } from '../scripts/lib/hosting.js'
import { approvalSummary, httpApprovals } from '../src/chain/approvals.js'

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

/** A list, and a vault that has these approvals: the same ones unless it says otherwise. */
const list = (leaves: readonly bigint[], inVault = leaves) => ({
  ...{ leaves, vault: approvalSummary(inVault) },
})

describe('the folder that goes to the host', () => {
  const built = join(root, 'dist')
  const folder = join(root, 'app')
  const online = join(folder, 'approvals.json')

  it('stops when the app is not built', () => {
    expect(() => appFolder(built, list([]), folder)).toThrow('not built')
    expect(() => updateApprovals(list([]), folder)).toThrow('host:app')
    expect(existsSync(folder)).toBe(false)
  })

  it('has the build and nothing left from before, and keeps the link to the project', () => {
    mkdirSync(join(built, 'assets'), { recursive: true })
    writeFileSync(join(built, 'index.html'), 'new')
    writeFileSync(join(built, 'assets/main-1.js'), '')
    mkdirSync(join(folder, '.vercel'), { recursive: true })
    writeFileSync(join(folder, '.vercel/project.json'), 'link')
    writeFileSync(join(folder, 'old.js'), '')
    appFolder(built, list([5n]), folder)
    expect(readFileSync(join(folder, 'index.html'), 'utf8')).toBe('new')
    expect(existsSync(join(folder, 'assets/main-1.js'))).toBe(true)
    expect(existsSync(join(folder, 'old.js'))).toBe(false)
    expect(readFileSync(join(folder, '.vercel/project.json'), 'utf8')).toBe('link')
    expect(readFileSync(online, 'utf8')).toBe(approvalsJson([5n]))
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
    expect(cache(APPROVALS_PATH)).toBe('no-store')
  })

  it('changes nothing but the list when there are new approvals', async () => {
    // A build made since then must not go online with the approvals.
    writeFileSync(join(built, 'index.html'), 'newer')
    const headers = readFileSync(join(folder, 'vercel.json'), 'utf8')
    updateApprovals(list([5n, 7n]), folder)
    expect(readFileSync(join(folder, 'index.html'), 'utf8')).toBe('new')
    expect(readFileSync(join(folder, 'vercel.json'), 'utf8')).toBe(headers)
    const served = () => Promise.resolve(new Response(readFileSync(online, 'utf8')))
    expect(await httpApprovals(APPROVALS_PATH, served)()).toEqual([5n, 7n])
  })

  it("refuses a list that isn't the vault's, and leaves the one online as it was", () => {
    const before = readFileSync(online, 'utf8')
    const cases: [bigint[], string][] = [
      [[], 'The list has 0 approvals and the vault 2. Bring back'],
      [[5n], 'The list has 1 approvals'],
      [[5n, 6n], 'not the same ones'],
      [[7n, 5n], 'not the same ones'],
      [[5n, 7n, 9n], 'run it again'],
    ]
    for (const [leaves, message] of cases) {
      const wrong = list(leaves, [5n, 7n])
      expect(() => updateApprovals(wrong, folder)).toThrow(message)
      expect(() => appFolder(built, wrong, folder)).toThrow(message)
    }
    // An old list for a new vault is no better.
    expect(() => updateApprovals(list([6n], []), folder)).toThrow('another vault')
    expect(readFileSync(online, 'utf8')).toBe(before)
    expect(readFileSync(join(folder, 'index.html'), 'utf8')).toBe('new')
  })
})

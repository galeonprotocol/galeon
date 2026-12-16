import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const zero = '0'.repeat(40)
const missing = '1'.repeat(40)
const hook = join(process.cwd(), '.husky/pre-push')
const scanner = 'scripts/scan-secrets.sh'

function sandbox(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'scan-range-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  mkdirSync(join(cwd, 'scripts'))
  copyFileSync(scanner, join(cwd, scanner))
  const run = (cmd, args, env = {}, input) =>
    spawnSync(cmd, args, {
      cwd,
      input,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', ...env },
    })
  const git = (...args) => {
    const result = run('git', args)
    assert.equal(result.status, 0, args[0])
    return result.stdout.trim()
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'fixture')
  git('config', 'user.email', 'fixture.invalid')
  function commit(secret) {
    const value = secret ? 'ghp_' + randomBytes(18).toString('hex') : 'clean'
    writeFileSync(join(cwd, 'input.txt'), value + '\n')
    git('add', 'input.txt')
    git('commit', '-qm', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  const old = commit(true)
  return { cwd, run, git, commit, old }
}

for (const [kind, base] of [
  ['new branch', zero],
  ['unfetched base', missing],
]) {
  test('pre-push on a non-origin remote: ' + kind, (t) => {
    const { run, git, commit, old } = sandbox(t)
    git('update-ref', 'refs/remotes/mirror/main', old)
    const push = (head) => {
      const ref = 'refs/heads/topic'
      return run('sh', [hook, 'backup'], {}, [ref, head, ref, base].join(' ') + '\n')
    }
    const clean = push(commit(false))
    assert.equal(clean.status, 0)
    if (base === missing) assert.match(clean.stderr, /git fetch/)
    const blocked = push(commit(true))
    assert.equal(blocked.status, 1)
    assert.match(blocked.stderr, /leaks found/)
  })

  test('CI push uses the merge base: ' + kind, (t) => {
    const { run, git, commit, old } = sandbox(t)
    git('update-ref', 'refs/remotes/origin/main', old)
    const push = (head) => {
      git('update-ref', 'refs/remotes/backup/topic', head)
      return run('sh', [scanner, base, head], { GITHUB_EVENT_NAME: 'push' })
    }
    assert.equal(push(commit(false)).status, 0)
    assert.equal(push(commit(true)).status, 17)
  })
}

test('CI already points main at the pushed tip and scans earlier commits in the event', (t) => {
  const { cwd, run, git, commit } = sandbox(t)
  const event = join(cwd, 'push.json')
  const push = (ids, size) => {
    const head = ids.at(-1)
    git('update-ref', 'refs/remotes/origin/main', head)
    writeFileSync(event, JSON.stringify({ size, commits: ids.map((id) => ({ id })) }))
    return run('sh', [scanner, missing, head], {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_EVENT_PATH: event,
    })
  }
  assert.equal(push([commit(false)]).status, 0)
  const dirty = commit(true)
  const tip = commit(false)
  assert.equal(push([dirty, tip]).status, 17)
  assert.equal(push([tip], 2).status, 17)
  assert.equal(push([missing, tip]).status, 1)
})

test('local setup hints, compatible v8 releases and the exact CI pin', (t) => {
  const { cwd, run, old } = sandbox(t)
  const args = [scanner, old, old]
  assert.match(run('/bin/sh', args, { PATH: cwd }).stderr, /brew install gitleaks/)
  writeFileSync(join(cwd, '.git/shallow'), old + '\n')
  assert.match(run('sh', args).stderr, /git fetch --unshallow/)
  rmSync(join(cwd, '.git/shallow'))
  // Override only the version probe. Scans still run the installed binary.
  const wrapper =
    '#!/bin/sh\nif [ "$1" = version ]; then echo "$VERSION"; else PATH="$REAL" exec gitleaks "$@"; fi\n'
  writeFileSync(join(cwd, 'gitleaks'), wrapper, { mode: 0o755 })
  const REAL = process.env.PATH
  const check = (VERSION, CI = 'false') =>
    run('sh', args, { PATH: cwd + ':' + REAL, REAL, VERSION, CI }).status
  assert.equal(check('v8.30.1', 'true'), 0)
  assert.equal(check('8.31.0', 'true'), 1)
  for (const v of ['8.30.1', '8.30.2', 'v8.31.0']) assert.equal(check(v), 0)
  for (const v of ['8.30.0', '8.9.9', '9.0.0']) assert.equal(check(v), 1)
})

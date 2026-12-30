// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-077
//
// What never leaves the machine or gets in unnoticed: secrets, other fields in a signed transaction, damaged
// contracts and uncommitted code. No chain. Run it with `pnpm local:test`.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { commitOf } from '../scripts/commit.mjs'
import { keccak, rpc } from './chain.mjs'
import { readBundle } from './deploy.mjs'
import { connect } from './network.mjs'
import { makeKeystore } from './rehearse.mjs'
import { confirmOnTerminal } from './sepolia.mjs'
import { castSigner, inspect, keystoreOptions } from './signer.mjs'
import { newWork, root, startProxy } from './test-copy.mjs'

let work, remove
before(() => ({ work, remove } = newWork()))
after(() => remove?.())

const TRANSACTION = {
  nonce: 3,
  gas: 3e6,
  highest: 30_000_000n,
  tip: 1_000_000n,
  data: '0x6001600155',
}

/** Runs `use` with these variables, and puts the old ones back. */
async function withVariables(variables, use) {
  const before = { ...process.env }
  Object.assign(process.env, variables)
  try {
    return await use()
  } finally {
    for (const name of Object.keys(variables)) {
      if (before[name] === undefined) delete process.env[name]
      else process.env[name] = before[name]
    }
  }
}

test('it signs with a keystore, and refuses any signed field that differs', () => {
  const folder = join(work, 'keys')
  mkdirSync(folder)
  const { deployer, options } = makeKeystore(folder)
  const raw = castSigner(options)(TRANSACTION)
  assert.equal(inspect(raw, TRANSACTION, deployer), keccak(raw))
  for (const [change, expected] of [
    [{ nonce: 4 }, /another nonce/],
    [{ gas: 3e6 + 1 }, /another gas/],
    [{ highest: 1n }, /another maxFeePerGas/],
    [{ tip: 1n }, /another maxPriorityFeePerGas/],
    [{ data: '0x6001600255' }, /other data/],
  ]) {
    assert.throws(() => inspect(raw, { ...TRANSACTION, ...change }, deployer), expected)
  }
  assert.throws(() => inspect('', TRANSACTION, deployer), /no signed transaction/)
  const other = '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB'
  assert.throws(() => inspect(raw, TRANSACTION, other), /the deployer is 0xdbF0/)

  // The same key on another chain, and with a recipient.
  const cast = (...args) =>
    execFileSync('cast', ['mktx', '--rpc-url', 'http://127.0.0.1:9', ...options, ...args], {
      encoding: 'utf8',
    }).trim()
  const fixed = ['--nonce', '3', '--gas-limit', '3000000', '--gas-price', '30000000']
  fixed.push('--priority-gas-price', '1000000')
  const elsewhere = cast('--chain', '8453', ...fixed, '--create', TRANSACTION.data)
  assert.throws(() => inspect(elsewhere, TRANSACTION, deployer), /another chainId/)
  const call = cast('--chain', '84532', ...fixed, other)
  assert.throws(() => inspect(call, TRANSACTION, deployer), /other data/)
  const paid = cast('--chain', '84532', ...fixed, '--value', '1', '--create', TRANSACTION.data)
  assert.throws(() => inspect(paid, TRANSACTION, deployer), /another value/)
})

test('a redirect to another machine is never followed', async () => {
  let isAsked = false
  const other = await startProxy('', () => {
    isAsked = true
    return '0x14a34'
  })
  const server = createServer((_, response) => {
    response.writeHead(307, { location: other.url }).end()
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  try {
    const url = 'http://127.0.0.1:' + server.address().port
    await assert.rejects(rpc(url, 'eth_chainId'))
    const node = connect(url, { tries: 1 })
    await assert.rejects(rpc(node, 'eth_chainId'), /failed 1 times: the node did not answer/)
    assert.equal(isAsked, false)
  } finally {
    server.close()
    other.stop()
  }
})

test('cast gets no password, no key and no address of a node', async () => {
  const folder = join(work, 'fake')
  mkdirSync(folder)
  const seen = join(work, 'seen')
  const script = `#!/bin/sh\n{ printf '%s\\n' "$@"; env; pwd; } > '${seen}'\necho 0x00\n`
  writeFileSync(join(folder, 'cast'), script)
  chmodSync(join(folder, 'cast'), 0o755)
  const variables = {
    PATH: folder + ':' + process.env.PATH,
    BASE_SEPOLIA_RPC_URL: 'https://example.com/made-up-secret',
    ETH_RPC_URL: 'https://example.com/made-up-secret',
    ETH_PASSWORD: 'made-up-secret',
    ETH_KEYSTORE: 'made-up-secret',
    CAST_PASSWORD: 'made-up-secret',
  }
  await withVariables(variables, () => castSigner(keystoreOptions({ account: 'dev' }))(TRANSACTION))
  const text = readFileSync(seen, 'utf8')
  assert.match(text, /^--account\ndev$/m)
  assert.equal(/made-up-secret|password|private-key|mnemonic|^ETH_/im.test(text), false)
  assert.match(text.trim().split('\n').at(-1), /galeon-sign-\w+$/) // an empty folder, away from any .env
})

test('the keystore is named once, and a person types the address', async () => {
  assert.throws(() => keystoreOptions({}), /Name the keystore/)
  assert.throws(() => keystoreOptions({ account: 'a', keystore: 'b' }), /not both/)
  assert.throws(() => keystoreOptions({ account: '../a' }), /Wrong account name/)
  assert.throws(() => keystoreOptions({ account: '--password' }), /Wrong account name/)
  await assert.rejects(confirmOnTerminal('?'), /a person has to type the address, in a terminal/)
})

test('no error shows the address of the node', async () => {
  const path = '/v2/made-up-secret'
  let url
  const proxy = await startProxy('', ({ method }) => {
    if (method === 'eth_chainId') throw new Error(`wrong key made-up-secret for ${url}`)
    throw Object.assign(new Error(), { drop: true })
  })
  url = proxy.url + path + '?key=another-secret'
  const node = connect(url, { tries: 2, pause: 1 })
  const hides = (method, expected) =>
    assert.rejects(rpc(node, method), ({ message, stack, cause }) => {
      assert.match(message, expected)
      assert.equal(/secret|127\.0\.0\.1/.test(message + stack + cause), false)
      return true
    })
  try {
    await hides('eth_chainId', /wrong key <node> for <node>/)
    await hides('eth_blockNumber', /failed 2 times: the node did not answer/)
  } finally {
    proxy.stop()
  }
})

test('no error shows a key alone, wherever the address has it', async () => {
  const { fetch } = globalThis
  // The node only repeats the key, not the address around it.
  const refuse = (key) => async () =>
    Response.json({ jsonrpc: '2.0', id: 1, error: { message: `invalid api key ${key}.` } })
  try {
    for (const [url, key] of [
      ['https://example.com/?apikey=Made-Up-Key', 'Made-Up-Key'],
      ['https://example.com/v2?chain=84532&apikey=Made-Up-Key', 'Made-Up-Key'],
      ['https://example.com/?apikey=Made%2FUp%2FKey', 'Made/Up/Key'],
      ['https://example.com/?apikey=Made%2FUp%2FKey', 'Made%2FUp%2FKey'],
      ['https://example.com/?Made-Up-Key', 'Made-Up-Key'],
      ['https://Made-Up-Key.example.com', 'Made-Up-Key'],
      ['https://base.made-up-key.example.com', 'made-up-key'],
      ['https://example.com/v2/Made-Up-Key', 'Made-Up-Key'],
    ]) {
      globalThis.fetch = refuse(key)
      await assert.rejects(rpc(connect(url), 'eth_chainId'), {
        message: 'eth_chainId: invalid api key <node>.',
      })
    }
  } finally {
    globalThis.fetch = fetch
  }
})

test('the commands refuse other networks, a missing setting and unknown options', () => {
  const settings = join(root, 'local/settings.base-sepolia.json')
  const open = join(work, 'open.json')
  const committed = JSON.parse(readFileSync(settings, 'utf8'))
  writeFileSync(open, JSON.stringify({ ...committed, upgradeAdmin: null }))
  const { BASE_SEPOLIA_RPC_URL: _, ...env } = process.env
  const run = (file, ...args) =>
    spawnSync('node', [join(root, 'local', file), ...args], { env, encoding: 'utf8' }).stderr
  const sepolia = ['--network', 'base-sepolia', '--settings']
  for (const file of ['deploy.mjs', 'upgrade.mjs']) {
    const more = file === 'upgrade.mjs' ? ['--release', '2'] : []
    for (const network of ['base', 'mainnet', 'sepolia', 'BASE-SEPOLIA', '84532']) {
      const text = run(file, '--network', network, '--settings', settings, ...more)
      assert.match(text, /the only public network is base-sepolia/)
    }
    assert.match(run(file, ...sepolia, open, ...more), /missing setting: upgradeAdmin/)
    const standIn = ['--stand-in', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB']
    assert.match(run(file, ...sepolia, settings, ...more, ...standIn), /only for a copy/)
    const secret = 'https://example.com/made-up-secret'
    const shown = run(file, ...sepolia, settings, ...more, '--rpc', secret)
    assert.match(shown, /Unknown option '--rpc'/)
    assert.equal(shown.includes('made-up-secret'), false)
    assert.match(run(file, ...sepolia, settings, ...more, '--send'), /Name the keystore/)
  }
  const both = run('deploy.mjs', ...sepolia, settings, '--send', '--check')
  assert.match(both, /Choose --send or --check/)
  const fixed = run('deploy.mjs', ...sepolia, settings, '--now', 'version=2')
  assert.match(fixed, /only for --check/)
})

test('the guide names the chain, the checked release and what to do with a stuck transaction', () => {
  const guide = readFileSync(join(root, 'local/BASE-SEPOLIA.md'), 'utf8')
  const lines = guide.split('\n').map((line) => line.trim())
  const signing = lines.filter((line) => /^cast (send|mktx|publish) /.test(line))
  assert.equal(signing.length, 6)
  for (const line of signing) assert.match(line, / --chain 84532 /)
  // The last upgrade in the record can be another one than the script has just checked.
  const codes = lines.filter((line) => line.startsWith('CODE=') && !line.includes('vaultCode'))
  assert.deepEqual(codes, Array(2).fill('CODE=<address of the new code>'))
  assert.match(guide, /^\*\*If a transaction gets stuck,\*\* wait .* run the same command again/m)
  assert.match(guide, /send nothing by hand from the deployer/i)
  const paragraphs = guide.split('\n\n').map((text) => text.replace(/\s+/g, ' ').trim())
  const about = (start) => paragraphs.find((text) => text.startsWith(start)) ?? ''
  const stuck = about('**If a `cast send` gets stuck,**')
  assert.match(stuck, /run the `--check` .* run the same `cast send` again, and send nothing else/)
  assert.match(stuck, /same nonce .* only one counts/)
  assert.match(stuck, /"Already known", "already imported" or "underpriced"/)
  assert.match(about('**If one of them gets'), /`pendingSettingsAdmin` .* `pendingUpgradeAdmin`/)
})

test('contracts.json is refused when a hash is not that of its code', () => {
  const right = {
    creationCodeSha256: createHash('sha256').update(Buffer.of(1)).digest('hex'),
    creationCodeKeccak256: keccak('0x01'),
    runtimeCodeKeccak256: keccak('0x02'),
    creationCode: '0x01',
    runtimeCode: '0x02',
  }
  const read = (contracts, releases) => {
    writeFileSync(join(work, 'contracts.json'), JSON.stringify({ contracts, releases }))
    return readBundle(work)
  }
  assert.deepEqual(read({ one: right }, { 2: right }).contracts, { one: right })
  for (const [name, value] of Object.entries(right)) {
    const last = value.endsWith('3') ? '4' : '3'
    const wrong = { ...right, [name]: value.slice(0, -1) + last }
    assert.throws(() => read({ one: wrong }), /another hash than its code: one/, name)
    assert.throws(() => read({}, { 2: wrong }), /another hash than its code: 2/, name)
  }
})

test('the export only names a commit when the working tree is clean', () => {
  const folder = join(work, 'repository')
  mkdirSync(folder)
  const git = (...args) =>
    execFileSync('git', args, { cwd: folder, stdio: 'pipe' }).toString().trim()
  git('init', '--quiet')
  writeFileSync(join(folder, 'one'), '1')
  assert.throws(() => commitOf(folder), /working tree has changes.*\n\?\? one/)
  git('add', 'one')
  const author = ['-c', 'user.name=test', '-c', 'user.email=test@example.com']
  git(...author, '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'one')
  assert.equal(commitOf(folder), git('rev-parse', 'HEAD'))
  writeFileSync(join(folder, 'one'), '2')
  assert.throws(() => commitOf(folder), /working tree has changes/)
  assert.equal(commitOf(folder, true), null)
})

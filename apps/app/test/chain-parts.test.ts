// SPDX-License-Identifier: GPL-3.0-or-later
// What comes from outside: the configuration, the node's answers and the approvals list.
import { MODULUS } from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { approvalSummary, httpApprovals, parseApprovals } from '../src/chain/approvals.js'
import type { VaultLog } from '../src/chain/binding.js'
import { connect } from '../src/chain/connect.js'
import { walletEvents } from '../src/chain/events.js'
import { galeonVault } from '../src/chain/galeon-vault.js'
import { type Deployment, deployed } from '../src/chain/deployment.js'
import { parseNetwork } from '../src/chain/network.js'
import { CallRefused, type Page, type RawLog, Rpc, httpTransport } from '../src/chain/rpc.js'
import { CallReverted, NotSent, relaySender } from '../src/chain/sender.js'
import { ConnectionError, DailyLimitError } from '../src/vault/vault.js'
import { VAULT, refusal } from './setup.js'

const reply = (body: unknown, ok = true) =>
  vi.fn(
    async () => new Response(JSON.stringify(body) ?? '', { status: ok ? 200 : 500 })
  ) as unknown as typeof fetch
const broken = vi.fn(async () => {
  throw new TypeError('offline')
}) as unknown as typeof fetch

describe('the network file', () => {
  const file = {
    chain: 84532,
    vault: '0x' + '11'.repeat(20),
    token: '0x' + '22'.repeat(20),
    keystore: '0x' + '33'.repeat(20),
    version: 1,
    configId: '0x' + 'AB'.repeat(32),
    startBlock: 100,
    readTag: 'latest',
    rpcUrl: 'https://example.org',
    logRange: 2000,
    approvalsUrl: '/approvals.json',
    senderUrl: 'http://localhost:4174/',
  }

  it('is read whole', () => {
    expect(parseNetwork(file)).toMatchObject({
      identity: { chain: 84532n, version: 1n, configId: 'ab'.repeat(32) },
      keystore: BigInt(file.keystore),
      startBlock: 100,
      logRange: 2000,
    })
  })

  it('is refused if anything is missing or malformed', async () => {
    const cases: [object, string][] = [
      ...Object.keys(file).map((k): [object, string] => [{ [k]: undefined }, `network ${k}`]),
      [{ vault: '0x11' }, 'network vault'],
      [{ chain: 1.5 }, 'network chain'],
      [{ chain: 1 }, 'network chain'],
      [{ chain: 8453 }, 'network chain'],
      ...['vault', 'token', 'keystore'].map((k): [object, string] => [
        { [k]: '0x' + '00'.repeat(20) },
        `network ${k}`,
      ]),
      ...[
        ...['https://…', 'https://example.org/…', 'https://...', 'https://', 'https://rpc'],
        ...['//example.org/rpc', '/\\example.org', 'http://localhost.example.org/'],
        ...['https://user:key@example.org', 'ftp://localhost/', 'example.org'],
        ...['https:example.org', 'https:/example.org', 'http:localhost:8545'],
      ].map((url): [object, string] => [{ senderUrl: url }, 'network senderUrl']),
      [{ rpcUrl: 'http://example.org' }, 'network rpcUrl'],
      [{ readTag: 'pending' }, 'network readTag'],
      [{ configId: 'ab'.repeat(32) }, 'network configId'],
    ]
    for (const [change, reason] of cases) {
      const read = async () => parseNetwork({ ...file, ...change })
      expect(await refusal(read())).toBe(reason)
    }
    expect(await refusal((async () => parseNetwork(null))())).toBe('network chain')
  })

  it('puts the app together, which downloads the circuit when it prepares', async () => {
    const get = vi.fn((_url: string) => Promise.reject(new TypeError('offline')))
    vi.stubGlobal('fetch', get)
    const pinned = (url: string) => ({ url, sha256: '' })
    const own = { wasm: pinned('https://app.example/a'), zkey: pinned('https://app.example/b') }
    // The files of a public return are only downloaded if someone makes one.
    const other = { wasm: pinned('https://app.example/c'), zkey: pinned('https://app.example/d') }
    const files = { transact_1x1: own, ragequit: other }
    const services = connect({ network: file, binding: galeonVault }, files, '/prover.js')
    expect(services.vault.identity.chain).toBe(84532n)
    expect(get).not.toHaveBeenCalled()
    await expect(services.prepare?.()).rejects.toThrow('artifact download')
    // One file after the other, and each is tried twice.
    expect(get.mock.calls.map(([url]) => url)).toEqual([own.wasm.url, own.wasm.url])
    vi.unstubAllGlobals()
  })
})

describe('a deployment', () => {
  const network = { chain: 84532 } as Deployment['network']

  it('has no field that would be published for nothing', () => {
    const extra = { ...network, adminKey: 'x' } as Deployment['network']
    expect(() => deployed({ network: extra, binding: galeonVault })).toThrow('"adminKey"')
  })

  it('has a binding with all its parts', () => {
    const start = (binding: unknown) => () => deployed({ network, binding } as Deployment)
    expect(start(undefined)).toThrow('no "settings.token.encode"')
    expect(start({})).toThrow('no "settings.token.encode"')
    const { decode } = galeonVault.owner
    expect(start({ ...galeonVault, owner: { decode } })).toThrow('no "owner.encode"')
    const { release } = galeonVault
    const unknown = { ...galeonVault, release: { ...release, known: [] } }
    expect(start(unknown)).toThrow('no "release.known"')
    for (const name of Object.keys(galeonVault)) {
      expect(start({ ...galeonVault, [name]: undefined })).toThrow(`no "${name}`)
    }
    expect(start({ ...galeonVault, reason: 'old root' })).toThrow('no "reason"')
  })

  it('says what is missing', () => {
    expect(() => deployed(undefined)).toThrow('Fill in apps/app/src/chain/deployment.ts')
    const half = { network, binding: galeonVault }
    expect(() => deployed(half)).toThrow('The field "vault" in apps/app/src/chain/deployment.ts')
    expect(() => connect(undefined, {} as never, '')).toThrow('no vault to talk to')
  })
})

describe('the node', () => {
  it('tells a refusal from a failure', async () => {
    const ask = (fetcher: typeof fetch) => httpTransport('/', fetcher)('eth_call', [])
    expect(await ask(reply({ result: '0x' }))).toBe('0x')
    await expect(ask(reply({ error: { data: '0xabcd' } }))).rejects.toEqual(
      new CallRefused('0xabcd')
    )
    for (const f of [broken, reply({}), reply(null), reply({ error: { code: -32005 } })]) {
      await expect(ask(f)).rejects.toThrow(ConnectionError)
    }
  })

  const word = '0x' + '0a'.repeat(32)
  const log = {
    address: '0x' + '5'.padStart(40, '0'),
    topics: [word],
    data: '0x',
    blockNumber: '0x5',
    blockHash: word,
    transactionHash: word,
    logIndex: '0x0',
  }

  it('asks for logs in pieces and puts them in order', async () => {
    const asked: unknown[] = []
    const rpc = new Rpc(async (_, [range]) => {
      const { fromBlock, toBlock } = range as Record<string, string>
      asked.push([Number(fromBlock), Number(toBlock)])
      const at = (blockNumber: string, logIndex: string) => ({ ...log, blockNumber, logIndex })
      return [at(toBlock, '0x2'), at(toBlock, '0x1'), at(fromBlock, '0x3')]
    }, 10)
    const pages: Page[] = []
    for await (const page of rpc.pages(5n, 1, 25)) pages.push(page)
    expect(pages.map(({ end }) => end)).toEqual([10, 20, 25])
    const found = pages.flatMap(({ logs }) => logs)
    expect(asked).toEqual([
      [1, 10],
      [11, 20],
      [21, 25],
    ])
    expect(found.map((l) => [l.blockNumber, l.index]).slice(0, 4)).toEqual([
      [1, 3],
      [10, 1],
      [10, 2],
      [11, 3],
    ])
  })

  it('takes no malformed answer', async () => {
    const answers = (x: unknown) => new Rpc(async () => x, 10)
    for (const change of [
      { address: '0x' + '6'.padStart(40, '0') },
      { blockNumber: '0x99' },
      { blockNumber: 5 },
      { transactionHash: '0x12' },
      { topics: undefined },
      { data: 'zz' },
      { removed: true },
    ]) {
      const first = answers([{ ...log, ...change }])
        .pages(5n, 1, 9)
        .next()
      await expect(first).rejects.toThrow(ConnectionError)
    }
    await expect(answers({}).pages(5n, 1, 9).next()).rejects.toThrow(ConnectionError)
    await expect(answers(null).block('latest')).rejects.toThrow(ConnectionError)
    await expect(answers('0x1').call({ to: 5n, data: '0x' })).rejects.toThrow(ConnectionError)
    await expect(answers({ status: null }).receipt('ab')).rejects.toThrow(ConnectionError)
    expect(await answers(null).receipt('ab')).toBeUndefined()
  })
})

// test/relay runs the same sender against the relay's own code.
describe('the relay, as the app hears it', () => {
  const tx = '0x' + 'AB'.repeat(32)
  const id = '0x' + 'cd'.repeat(32)
  const done = { status: 'done', id, transaction: tx }
  const pending = { status: 'pending', id }
  const error = (code: unknown) => ({ error: code })
  const quick = { answer: 1000, pause: 1, longest: 2, total: 500 }

  /** Gives these answers in turn, and the last one from then on. `null` is a lost one. */
  function relay(...answers: unknown[]) {
    const asked: [string, unknown][] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      asked.push([url, JSON.parse(init.body as string)])
      const body = answers.length > 1 ? answers.shift() : answers[0]
      if (body === null) throw new TypeError('offline')
      return { json: async () => body } as Response
    }) as unknown as typeof fetch
    const send = (url = 'https://r.example', patience = quick) =>
      relaySender(url, patience, fetcher).send({ to: 5n, data: '0x01' })
    return { asked, send }
  }
  const call = { to: '0x' + '5'.padStart(40, '0'), data: '0x01' }

  it('sends the call and follows it until it is in a block', async () => {
    for (const url of ['https://r.example', 'https://r.example/']) {
      const { asked, send } = relay(pending, error('unavailable'), pending, done)
      expect(await send(url)).toBe('ab'.repeat(32))
      const status = ['https://r.example/status', { id }]
      expect(asked).toEqual([['https://r.example/', call], status, status, status])
    }
  })

  it('sends the same call again when that is safe', async () => {
    const passing = ['in_progress', 'busy', 'sponsor_refused', 'unavailable', 'internal'].map(error)
    const lost = [null, { status: 'done', id }, error({ code: '502' }), {}]
    for (const first of [...passing, ...lost, { status: 'expired', id }]) {
      const { asked, send } = relay(first, done)
      expect(await send()).toBe('ab'.repeat(32))
      expect(asked).toEqual([asked[0], asked[0]])
    }
    // It was sent, and the relay forgot it or gave it up.
    for (const later of [error('not_found'), { status: 'expired', id }]) {
      const { asked, send } = relay(pending, later, done)
      await send()
      expect(asked.map(([url]) => new URL(url).pathname)).toEqual(['/', '/status', '/'])
    }
  })

  it('says that nothing was sent only for the four codes, and only at first', async () => {
    for (const code of ['bad_request', 'too_large', 'call_not_allowed', 'origin_not_allowed']) {
      await expect(relay(error(code)).send()).rejects.toEqual(new NotSent(code))
      for (const before of [null, error('busy'), pending]) {
        const sent = relay(before, error(code)).send()
        await expect(sent).rejects.toMatchObject({ unanswered: true })
      }
    }
  })

  it('admits it does not know after any other answer', async () => {
    const final = ['already_sent', 'too_many_reverts', 'too_much_gas', 'odd']
    for (const code of [...final, 'not_found', 'method_not_allowed']) {
      const { asked, send } = relay(error(code))
      await expect(send()).rejects.toMatchObject({ unanswered: true })
      expect(asked).toHaveLength(1)
    }
  })

  it('says when the relay has paid for all it can today, also later on', async () => {
    for (const before of [[], [null], [pending]]) {
      const sent = relay(...before, error('daily_limit')).send()
      await expect(sent).rejects.toBeInstanceOf(DailyLimitError)
      await expect(sent).rejects.toMatchObject({ unanswered: true })
    }
  })

  it('stops asking a relay that never answers, or never finishes', async () => {
    const silent = relay(null)
    await expect(silent.send()).rejects.toMatchObject({ unanswered: true })
    expect(silent.asked).toHaveLength(3)
    const patchy = relay(null, null, error('busy'), null, null, done)
    expect(await patchy.send()).toBe('ab'.repeat(32))
    const slow = relay(pending)
    const sent = slow.send(undefined, { ...quick, total: 30 })
    await expect(sent).rejects.toMatchObject({ unanswered: true })
  })

  it('waits no longer than it should for a request that hangs', async () => {
    const hanging = ((_: string, { signal }: RequestInit) =>
      new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('late')))
      })) as unknown as typeof fetch
    // One limit for each request, and one for all of them.
    for (const limits of [{ answer: 20 }, { answer: 60_000, total: 60 }]) {
      const sender = relaySender('/relay', { ...quick, ...limits }, hanging)
      const start = performance.now()
      const sent = sender.send({ to: 5n, data: '0x01' })
      await expect(sent).rejects.toMatchObject({ unanswered: true })
      expect(performance.now() - start).toBeLessThan(400)
    }
  })

  it('asks less and less often', async () => {
    const timer = vi.spyOn(globalThis, 'setTimeout')
    await relay(pending, pending, pending, pending, done).send(undefined, {
      ...{ ...quick, pause: 2, longest: 8 },
    })
    const pauses = timer.mock.calls.map(([, ms]) => ms)
    timer.mockRestore()
    expect(pauses).toEqual([2, 4, 8, 8])
  })

  it('passes on a revert, with its transaction if it has one', async () => {
    const reverted = relay({ status: 'reverted', id, transaction: tx })
    await expect(reverted.send()).rejects.toEqual(new CallReverted('ab'.repeat(32)))
    await expect(relay(error('would_revert')).send()).rejects.toEqual(new CallReverted())
  })
})

describe('the approvals list', () => {
  it('is all valid or empty', async () => {
    expect(parseApprovals({ leaves: ['1', '2'] })).toEqual([1n, 2n])
    for (const bad of [null, {}, { leaves: 'x' }, { leaves: [1] }, { leaves: ['1', '-2'] }]) {
      expect(parseApprovals(bad)).toEqual([])
    }
    expect(parseApprovals({ leaves: [String(MODULUS)] })).toEqual([])
    expect(await httpApprovals('/', reply({ leaves: ['7'] }))()).toEqual([7n])
    expect(await httpApprovals('/', reply({ leaves: ['7'] }, false))()).toEqual([])
    expect(await httpApprovals('/', broken)()).toEqual([])
  })

  it('has the root of its only leaf, and none when empty', () => {
    expect(approvalSummary([7n])).toEqual({ root: 7n, size: 1 })
    expect(approvalSummary([])).toEqual({ root: 0n, size: 0 })
  })
})

describe('events', () => {
  const raw = (tx: string, index: number): RawLog => ({
    ...{ address: '', topics: [], data: '', blockNumber: 1, blockHash: 'aa'.repeat(32) },
    tx,
    index,
  })
  const note: VaultLog = { kind: 'note', leaf: 0, commitment: 9n, time: 3n, envelope: '02' }
  const deposit: VaultLog = {
    ...{ kind: 'deposit', commitment: 9n, funder: 1n, value: 2n, aspEnvelope: '02' },
  }
  const spend = (nullifiers: bigint[]): VaultLog => ({
    kind: 'withdrawal',
    nullifiers,
    amountOut: 1n,
  })

  it('refuses logs that do not add up to one operation each', async () => {
    const cases: [[string, VaultLog][], string][] = [
      [[['a', note]], 'unclaimed note'],
      [
        [
          ['a', note],
          ['b', deposit],
        ],
        'unclaimed note',
      ],
      [[['a', deposit]], 'output count'],
      [
        [
          ['a', { ...note, commitment: 8n }],
          ['a', deposit],
        ],
        'output count',
      ],
      [
        [
          ['a', note],
          ['a', note],
          ['a', deposit],
        ],
        'output count',
      ],
      [
        [
          ['a', note],
          ['a', { kind: 'exit', nullifier: 1n }],
          ['a', deposit],
        ],
        'output count',
      ],
      [
        [
          ['a', note],
          ['a', spend([1n, 2n])],
        ],
        'shape',
      ],
    ]
    for (const [logs, reason] of cases) {
      const placed = logs.map(([tx, log], i) => ({ raw: raw(tx, i), log }))
      expect(await refusal((async () => walletEvents(VAULT, placed))())).toBe(reason)
    }
    const two = [note, spend([1n]), { ...note, leaf: 1 }, spend([2n])]
    const placed = two.map((log, i) => ({ raw: raw('a', i), log }))
    expect(walletEvents(VAULT, placed)).toHaveLength(2)
    const exit = [{ raw: raw('b', 9), log: { kind: 'exit', nullifier: 7n } as const }]
    expect(walletEvents(VAULT, exit)).toMatchObject([{ kind: 'exit', nullifier: 7n, tx: 'b' }])
  })
})

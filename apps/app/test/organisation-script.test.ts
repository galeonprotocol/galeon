// SPDX-License-Identifier: GPL-3.0-or-later
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { Trees, encodeCode, vaultStateOf } from '@galeon/wallet-core'
import { Transaction, addr } from 'micro-eth-signer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Account } from '../src/chain/account.js'
import { testAccount } from '../scripts/lib/test-account.js'
import {
  approvalKeys,
  approvalsJson,
  checkNetwork,
  commands,
  payee,
  readApprovals,
  vaultApprovals,
} from '../scripts/lib/commands.js'
import { nodeProver } from '../scripts/lib/prover.js'
import { App } from '../src/app/app.js'
import { approvalSummary } from '../src/chain/approvals.js'
import { formatAddress } from '../src/app/format.js'
import { type Call, CallRefused, type Transport, hexAddress } from '../src/chain/rpc.js'
import { SimulatedVault } from './double/simulated-vault.js'
import type { ConnectionError } from '../src/vault/vault.js'
import { galeonVault } from '../src/chain/galeon-vault.js'
import { answer, callOf, readAnswer } from './double/abi.js'
import { chainOver } from './double/chain.js'
import { SHOP, USDC, VAULT, prover, refusal, verify } from './setup.js'

const [payer, publisher] = [1, 2].map(() => addr.random().privateKey)
const folder = mkdtempSync(join(tmpdir(), 'organisation-'))
const SEED = new Uint8Array(32).fill(7)
/** The vault is deployed with it. */
const { pub: approvalsKey } = await approvalKeys(Buffer.from(SEED).toString('hex'))
const approvalsFile = join(folder, 'approvals.json')
afterEach(() => rmSync(approvalsFile, { force: true }))

/** The vault double with accounts and a token in front: it runs signed transactions. */
function node() {
  let clock = 1_800_000_000
  const vault = new SimulatedVault({ identity: VAULT, verify, now: () => clock++ })
  const chain = chainOver(
    vault,
    () => readApprovals(approvalsFile),
    BigInt(addr.fromPrivateKey(publisher)),
    approvalsKey
  )
  let allowance = 0n
  const from: string[] = []
  const fixed: Record<string, string> = {
    eth_chainId: '0x' + VAULT.chain.toString(16),
    eth_estimateGas: '0x7a120',
    eth_gasPrice: '0x3b9aca00',
    eth_maxPriorityFeePerGas: '0x1',
  }
  const known = new Map<string, unknown>()
  const nonces: bigint[] = []
  /** The simulated vault names its own transactions. Here they have the signed one's hash. */
  const names = new Map<string, string>()
  const land = async (call: Call, hash: string) => {
    const tx = '0x' + (await chain.send(call))
    names.set(tx, hash)
    known.set(hash, await chain.transport('eth_getTransactionReceipt', [tx]))
  }
  const transport: Transport = async (method, params) => {
    if (method === 'eth_getTransactionCount') return '0x' + from.length.toString(16)
    if (method in fixed) return fixed[method]
    const [first] = params as [{ to: string; data: string } & string]
    if (method === 'eth_call' && BigInt(first.to) === VAULT.token) {
      return '0x' + allowance.toString(16).padStart(64, '0')
    }
    if (method === 'eth_getTransactionReceipt' && known.has(first)) return known.get(first)
    if (method === 'eth_getLogs') {
      const logs = (await chain.transport(method, params)) as { transactionHash: string }[]
      return logs.map((l) => ({
        ...l,
        transactionHash: names.get(l.transactionHash) ?? l.transactionHash,
      }))
    }
    if (method !== 'eth_sendRawTransaction') return chain.transport(method, params)
    const tx = Transaction.fromHex(first)
    const { address } = tx.recoverSender()
    from.push(address)
    const { to, data } = tx.raw
    nonces.push(tx.raw.nonce)
    const hash = '0x' + tx.hash.replace(/^0x/, '')
    if (BigInt(to) === VAULT.token) {
      allowance = BigInt('0x' + data.slice(-64))
      known.set(hash, { status: '0x1', blockNumber: '0x1' })
    } else await land({ to: BigInt(to), data, from: BigInt(address) }, hash)
    return hash
  }
  return { vault, chain, transport, from, nonces, fixed, allowed: () => allowance }
}

async function organisation(bend: (real: Transport) => Transport = (real) => real) {
  const net = node()
  const network = {
    ...{ ...net.chain.network, rpcUrl: '', logRange: 100, approvalsUrl: '', senderUrl: '' },
  }
  const run = await commands({
    ...{ network, transport: bend(net.transport), binding: galeonVault, approvalsFile },
    // The script's own prover.
    ...{ prover: nodeProver },
    ...{
      payerKey: payer,
      publisherKey: publisher,
      approvalSeed: Buffer.from(SEED).toString('hex'),
    },
  })
  return { ...net, network, run }
}

describe('paying from the command line', () => {
  it('pays the last person registered, approves it, and the person withdraws', async () => {
    const { vault, chain, network, transport, run, from, allowed } = await organisation()
    const app = new App({ vault: chain.connect(), prover }, () => {})
    expect(await refusal(run.lastOwner())).toBe('unregistered')
    expect(await refusal(run.pay(5n, USDC))).toBe('unregistered')
    await app.create()
    expect(formatAddress(await run.lastOwner())).toBe(app.address)

    const tx = await run.pay(await run.lastOwner(), 75n * USDC)
    expect(allowed()).toBe(75n * USDC)
    await app.check()
    expect(app.state.wallet).toMatchObject({ balance: 75n * USDC, available: 0n })
    const asked = { network, transport, binding: galeonVault }
    expect(await vaultApprovals(asked)).toEqual({ size: 0, root: 0n })
    expect(await run.approve('0x' + tx)).toBe(true)
    // The host's folder takes a list only if it is this one.
    const leaves = readApprovals(approvalsFile)
    expect(leaves).toHaveLength(1)
    expect(await vaultApprovals(asked)).toEqual(approvalSummary(leaves))
    await app.check()
    expect(app.state.wallet.available).toBe(75n * USDC)
    app.openWithdraw()
    await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
    expect(new Set(from)).toEqual(new Set([payer, publisher].map((k) => addr.fromPrivateKey(k))))
  })

  it('asks for an allowance only when it needs one, and approves a payment once', async () => {
    const { chain, run, from } = await organisation()
    const app = new App({ vault: chain.connect(), prover }, () => {})
    await app.create()
    const owner = await run.lastOwner()
    const first = await run.pay(owner, 5n * USDC)
    expect(from).toHaveLength(2)
    await run.pay(owner, 5n * USDC) // the double never lowers the allowance
    expect(from).toHaveLength(3)
    await run.approve(first)
    await run.approve(first)
    expect(readApprovals(approvalsFile)).toHaveLength(1)
    expect(await refusal(run.approve('ab'.repeat(32)))).toBe('payment not found')
  })

  it('names the payment that may have gone through', async () => {
    let cut = false
    const { chain, run, vault } = await organisation((real) => async (method, params) => {
      const answer = await real(method, params)
      if (cut && method === 'eth_sendRawTransaction') throw new Error('gone')
      return answer
    })
    const app = new App({ vault: chain.connect(), prover }, () => {})
    await app.create()
    const owner = await run.lastOwner()
    await run.pay(owner, 5n * USDC)
    cut = true
    const err = await run.pay(owner, 5n * USDC).catch((x: unknown) => x)
    expect(err).toMatchObject({ unanswered: true, tx: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect((await vault.history()).log.filter((e) => e.kind === 'deposit')).toHaveLength(2)
    cut = false
    expect(await run.approve((err as ConnectionError).tx as string)).toBe(true)
  })

  it('names the last to register, also when that person had registered before', async () => {
    const { vault, chain, run } = await organisation()
    const [ana, luis] = [0, 1].map(() => new App({ vault: chain.connect(), prover }, () => {}))
    await ana.create()
    await luis.create()
    expect(formatAddress(await run.lastOwner())).toBe(luis.address)
    const read = vault.history.bind(vault)
    vi.spyOn(vault, 'history').mockImplementation(async () => {
      const { log, ...rest } = await read()
      const again = { height: log.length + 1, tx: 'ab'.repeat(32), blockHash: 'ef'.repeat(32) }
      const all = [...log, { ...log[0], ...again }]
      return { ...rest, log: all, state: vaultStateOf(Trees.of(all), all) }
    })
    expect(formatAddress(await run.lastOwner())).toBe(ana.address)
  })

  it('never drops an approval that the vault has', async () => {
    const { chain, run } = await organisation()
    const app = new App({ vault: chain.connect(), prover }, () => {})
    await app.create()
    const owner = await run.lastOwner()
    const txs = [await run.pay(owner, USDC), await run.pay(owner, USDC), await run.pay(owner, USDC)]
    await run.approve(txs[0])
    await run.approve(txs[1])
    const [one, two] = readApprovals(approvalsFile)
    const send = vi.spyOn(chain, 'send')
    // The double takes a list only if this file has it, as a vault that checks nothing would.
    for (const list of [undefined, [], [one], [two, one], [5n, two]]) {
      if (list) writeFileSync(approvalsFile, approvalsJson(list))
      else rmSync(approvalsFile)
      await expect(run.approve(txs[2])).rejects.toThrow('missing approvals that the vault has')
      expect(readApprovals(approvalsFile)).toEqual(list ?? [])
    }
    expect(send).not.toHaveBeenCalled()
    // Another process is at it.
    writeFileSync(approvalsFile, approvalsJson([one, two]))
    writeFileSync(`${approvalsFile}.lock`, '')
    await expect(run.approve(txs[2])).rejects.toThrow('another approval is running')
    rmSync(`${approvalsFile}.lock`)
    await run.approve(txs[2])
    expect(readApprovals(approvalsFile)).toHaveLength(3)
    expect(existsSync(`${approvalsFile}.lock`)).toBe(false)
  })

  it('does not pay when the approval seed belongs to another vault', async () => {
    const { chain, run, from } = await organisation((real) => async (method, params) => {
      const { data } = (params[0] ?? {}) as { data?: string }
      const asked =
        method === 'eth_call' &&
        data !== undefined &&
        BigInt((params[0] as { to: string }).to) !== VAULT.token
      const key = asked && callOf(data).name === 'approvalsEncryptionKey'
      return key ? '0x' + '12'.repeat(32) : real(method, params)
    })
    const app = new App({ vault: chain.connect(), prover }, () => {})
    await app.create()
    await expect(run.pay(await run.lastOwner(), USDC)).rejects.toThrow('the approval seed')
    expect(from).toEqual([])
  })

  it('takes no payment and no new person to code it does not know, and the rest goes on', async () => {
    const { vault, chain, run, from } = await organisation()
    const app = new App({ vault: chain.connect(), prover }, () => {})
    await app.create()
    const owner = await run.lastOwner()
    const tx = await run.pay(owner, 75n * USDC)
    chain.upgrade(2n)
    const before = (await vault.history()).log.length
    const sent = from.length
    // More than the token already allows, so an allowance would go out first.
    expect(await refusal(run.pay(owner, 500n * USDC))).toBe('unknown release')
    expect(from).toHaveLength(sent)
    // The vault's own call stops too, whoever makes it.
    expect(await refusal(chain.connect().deposit({} as never))).toBe('unknown release')
    const late = new App({ vault: chain.connect(), prover }, () => {})
    await late.create()
    expect(late.state.screen).toEqual({ name: 'start', problem: 'update' })
    expect((await vault.history()).log).toHaveLength(before)

    expect(await run.approve(tx)).toBe(true)
    await app.check()
    expect(app.state.wallet.available).toBe(75n * USDC)
    app.openWithdraw()
    await app.withdraw({ amount: 'all', destination: formatAddress(SHOP) })
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })

  it('keeps the approval key, and stops on a damaged list', async () => {
    const [one, two] = [await organisation(), await organisation()]
    expect(one.run.approvalKey).toBe(two.run.approvalKey)
    expect(one.run.approvalKey).toMatch(/^[0-9a-f]{64}$/)
    await expect(approvalKeys('0x12')).rejects.toThrow('32 bytes')
    writeFileSync(approvalsFile, '{"leaves":["x"]}')
    expect(() => readApprovals(approvalsFile)).toThrow('damaged')
    writeFileSync(approvalsFile, '{"leaves":[]}')
    expect(readApprovals(approvalsFile)).toEqual([])
  })
})

/** An owner record with something in it changed. */
const record = (data: unknown, change: object) =>
  answer('ownerRecord', { ...readAnswer('ownerRecord', data as string), ...change })

describe('checking a deployment', () => {
  const network = async () => {
    const { chain, transport, vault } = node()
    const settings = {
      ...chain.network,
      ...{ rpcUrl: '', logRange: 100, approvalsUrl: '', senderUrl: '' },
    }
    const check = (change: object = {}, through: Transport = transport) =>
      checkNetwork({
        network: { ...settings, ...change },
        transport: through,
        binding: galeonVault,
      })
    return { chain, transport, vault, check }
  }

  it('reads the vault as the app does, and sends nothing', async () => {
    const { chain, check, vault } = await network()
    expect(await check()).toBe('ok: 0 events, 0 people registered')
    await new App({ vault: chain.connect(), prover }, () => {}).create()
    expect(await check()).toBe('ok: 1 events, 1 people registered')
    expect((await vault.history()).log).toHaveLength(1)
  })

  it('notices a network file that is not the one of this vault', async () => {
    const { check } = await network()
    const cases: [object, string][] = [
      [{ identity: { ...VAULT, token: 5n } }, 'another token'],
      [{ identity: { ...VAULT, version: 2n } }, 'another version'],
      [{ identity: { ...VAULT, configId: 'c1'.repeat(32) } }, 'another configId'],
      [{ keystore: 5n }, 'another keystore'],
    ]
    for (const [change, message] of cases) await expect(check(change)).rejects.toThrow(message)
  })

  it('notices code that this app does not know', async () => {
    const { chain, check } = await network()
    const refuses = () => {
      throw new CallRefused('0x')
    }
    for (const release of [2n, () => '0x', () => '0x' + 'ff'.repeat(33), refuses]) {
      chain.upgrade(release)
      expect(await refusal(check())).toBe('unknown release')
    }
    chain.upgrade(1n)
    expect(await check()).toMatch(/^ok/)
  })

  it('notices another chain, a late start block and a wrong owner record', async () => {
    const { chain, check, transport } = await network()
    await new App({ vault: chain.connect(), prover }, () => {}).create()
    await expect(check({ identity: { ...VAULT, chain: 1n } })).rejects.toThrow('not 1')
    await expect(check({ startBlock: 2 })).rejects.toThrow('startBlock is 2, and')
    await expect(check({ startBlock: 0 })).rejects.toThrow('startBlock is 0, and')
    const wrong: Transport = async (method, params) => {
      const result = await transport(method, params)
      const { data } = (params[0] ?? {}) as { data?: string }
      const owner = method === 'eth_call' && callOf(data!).name === 'ownerRecord'
      return owner ? record(result, { registered: false }) : result
    }
    await expect(check({}, wrong)).rejects.toThrow('owner record')
    // Also before anyone registered.
    const { check: early, transport: empty } = await network()
    const somebody: Transport = async (method, params) => {
      const { data } = (params[0] ?? {}) as { data?: string }
      const owner = method === 'eth_call' && callOf(data!).name === 'ownerRecord'
      const result = await empty(method, params)
      return owner ? record(result, { registered: true }) : result
    }
    await expect(early({}, somebody)).rejects.toThrow('owner record')
  })
})

describe('who to pay', () => {
  const owner = BigInt('0x90f8bf6a479f320ead074411a4b0e7944ea8c9c1')
  const TEST = 84532n
  const code = encodeCode(owner, TEST)

  it('comes from the code on the screen, and for now from an address', async () => {
    const { chain, run } = await organisation()
    const app = new App({ vault: chain.connect(), prover }, () => {})
    await app.create()
    expect(payee(app.code!, VAULT.chain)).toBe(await run.lastOwner())
    expect(payee(app.address!, VAULT.chain)).toBe(await run.lastOwner())
    for (const text of [code, ` ${code}\n`]) expect(payee(text, TEST)).toBe(owner)
  })

  it('is nobody if something is wrong with it, and it says what', () => {
    const swapped = code.slice(0, -1) + (code.endsWith('q') ? 'p' : 'q')
    for (const text of [
      '',
      'ana',
      swapped,
      code.slice(0, -1),
      code + 'q',
      `${code.slice(0, 9)} ${code.slice(9)}`,
    ])
      expect(() => payee(text, TEST)).toThrow('has a mistake or a part is missing')
    expect(() => payee(encodeCode(owner, 8453n), TEST)).toThrow('another network')
    for (const text of ['0x', '0x12', '0x' + '0'.repeat(40), hexAddress(owner).replace('b', 'B')])
      expect(() => payee(text, TEST)).toThrow('not complete or has a mistake')
    expect(() => payee(code, 1n)).toThrow('code chain')
  })
})

describe('an account', () => {
  it('gives each transaction its own number', async () => {
    const { transport, nonces } = node()
    const account = testAccount(payer, VAULT.chain, transport)
    const call = { to: VAULT.token, data: '0x' + '00'.repeat(32) }
    await Promise.all([account.send(call), account.send(call), account.send(call)])
    expect(nonces).toEqual([0n, 1n, 2n])
  })

  it('signs for its chain only', async () => {
    const { transport, fixed, chain } = node()
    const account = testAccount(payer, VAULT.chain, transport)
    expect(hexAddress(account.address)).toBe(addr.fromPrivateKey(payer).toLowerCase())
    fixed.eth_chainId = '0x1'
    await expect(account.send({ to: 5n, data: '0x01' })).rejects.toThrow('another chain')
    fixed.eth_chainId = 'x'
    await expect(account.send({ to: 5n, data: '0x01' })).rejects.toThrow('unexpected answer')
    // `latest` asks for the number of the last one in a block, and `pending` for the next free one.
    const asked: unknown[] = []
    for (const after of [undefined, 'pending', 'latest'] as const) {
      const options = { address: 1n, chain: VAULT.chain, after, sign: () => ({ raw: '', tx: '' }) }
      const listening: Transport = async (method, params) => {
        if (method === 'eth_getTransactionCount') asked.push(params[1])
        return '0x1'
      }
      const one = new Account({ ...options, transport: listening })
      await one.send({ to: 5n, data: '0x01' }).catch(() => {})
    }
    expect(asked).toEqual(['pending', 'pending', 'latest'])
    expect(chain.seen).toEqual([])
    expect(inspect(account)).not.toContain(payer.slice(2))
  })
})

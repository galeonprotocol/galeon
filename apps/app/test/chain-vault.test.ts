// SPDX-License-Identifier: GPL-3.0-or-later
// The whole journey over RPC, with real proofs and signatures, against the vault double.
import {
  type ExitEvent,
  type VaultIdentity,
  Trees,
  WalletError,
  signRegistration,
  vaultStateOf,
} from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { Rpc, type Transport } from '../src/chain/rpc.js'
import { CallReverted, NotSent } from '../src/chain/sender.js'
import { ApprovalService, Organisation } from '../scripts/lib/organisation.js'
import { SimulatedVault } from './double/simulated-vault.js'
import { ConnectionError } from '../src/vault/vault.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { Withdrawal } from '../src/wallet/withdrawal.js'
import { type Log, callOf, edited } from './double/abi.js'
import { PUBLISHER, chainOver } from './double/chain.js'
import { PAYER, SHOP, USDC, VAULT, prover, refusal, verify } from './setup.js'

async function network() {
  let clock = 1_800_000_000
  const vault = new SimulatedVault({ identity: VAULT, verify, now: () => clock++ })
  const chain = chainOver(vault)
  const connected = chain.connect({ sender: chain.as(PAYER) })
  const approvals = await ApprovalService.start(connected, chain.approve, [PAYER])
  const organisation = new Organisation(connected, prover, approvals, PAYER)
  const pay = async (owner: bigint, value: bigint) =>
    approvals.review(await organisation.pay(owner, value))
  const wallet = (through = chain.connect()) => WalletSession.create(through, prover, newPhrase())
  return { vault, chain, organisation, approvals, pay, wallet }
}

const withdrawAll = async (ana: WalletSession) => {
  const withdrawal = await Withdrawal.plan(ana, 'all', SHOP)
  return () => withdrawal.run(() => {})
}
const fails = (run: Promise<unknown>) =>
  run.then(
    () => 'accepted',
    (err: unknown) => (err instanceof ConnectionError ? { unanswered: err.unanswered } : err)
  )

describe('a vault over RPC', () => {
  it('registers, pays, approves and withdraws', async () => {
    const { vault, wallet, organisation, approvals, pay } = await network()
    const ana = await wallet()
    expect((await ana.view()).balance).toBe(0n)
    const tx = await organisation.pay(ana.owner, 75n * USDC)
    expect(await ana.view()).toMatchObject({ balance: 75n * USDC, available: 0n })
    expect(await approvals.review(tx)).toBe(true)
    const [part] = await ana.plan(30n * USDC)
    await ana.send(await ana.prove(part, SHOP))
    expect(vault.paidTo(SHOP)).toBe(30n * USDC)
    await pay(ana.owner, 5n * USDC)
    await (
      await withdrawAll(ana)
    )()
    expect(vault.paidTo(SHOP)).toBe(80n * USDC)
    expect((await ana.view()).balance).toBe(0n)
  })

  it('is told who makes a call that only one account may make', async () => {
    const { chain, organisation, wallet, approvals } = await network()
    const ana = await wallet()
    // Without the account, and from the wrong one, the vault refuses before anything is sent.
    for (const address of [undefined, PUBLISHER]) {
      const sender = { address, send: vi.fn(chain.send) }
      const other = new Organisation(chain.connect({ sender }), prover, approvals, PAYER)
      expect(await refusal(other.pay(ana.owner, USDC))).toBe('CallerNotFunder')
      expect(sender.send).not.toHaveBeenCalled()
    }
    for (const address of [undefined, PAYER]) {
      const sender = { address, send: vi.fn(chain.send) }
      const publishing = chain.connect({ sender }).publishApprovals({ root: 0n, size: 0 })
      expect(await refusal(publishing)).toBe('CallerNotPublisher')
      expect(sender.send).not.toHaveBeenCalled()
    }
    expect(await approvals.review(await organisation.pay(ana.owner, USDC))).toBe(true)
  })

  it('knows its owner record and gives refusals their reason', async () => {
    const { chain, wallet } = await network()
    const connected = chain.connect()
    const phrase = newPhrase()
    const ana = await WalletSession.create(connected, prover, phrase)
    expect((await connected.ownerRecord(ana.owner)).keys?.pub).toHaveLength(64)
    expect((await connected.ownerRecord(5n)).keys).toBeUndefined()
    const again = connected.register(ana.owner, (terms) => signRegistration(phrase, VAULT, terms))
    expect(await refusal(again)).toBe('registered')
    // The vault already has these keys, so the wallet opens.
    expect((await WalletSession.create(connected, prover, phrase)).owner).toBe(ana.owner)
    await wallet()
  })

  it('reads only what is new, and starts over when a block was replaced', async () => {
    const { vault, chain, wallet, pay } = await network()
    const mine = chain.connect()
    const ana = await wallet(mine)
    await pay(ana.owner, USDC)
    await ana.view()
    chain.seen.length = 0
    await ana.view()
    expect(chain.seen).not.toContain('eth_getLogs')
    const other = new SimulatedVault({ identity: VAULT, verify })
    await WalletSession.create(other, prover, newPhrase())
    await WalletSession.create(other, prover, newPhrase())
    await WalletSession.create(other, prover, newPhrase())
    await WalletSession.create(other, prover, newPhrase())
    vi.spyOn(vault, 'history').mockImplementation(() => other.history())
    chain.leaves.length = 0
    expect((await mine.history()).log).toEqual(
      (await other.history()).log.map(({ height }) => expect.objectContaining({ height }))
    )
  })
})

describe('an endpoint that lies or fails', () => {
  it('is caught when it hides or changes an event', async () => {
    const { chain, wallet, pay } = await network()
    const ana = await wallet()
    await pay(ana.owner, USDC)
    const edit = (name: string, change: Record<string, unknown>) => (logs: Logs) =>
      logs.map((l) => edited(l, name, change))
    type Logs = Log[]
    const bends: ((logs: Logs) => Logs)[] = [
      (logs) => logs.slice(0, -2),
      (logs) => logs.slice(1),
      edit('NoteAdded', { envelope: '0x' + '02'.repeat(314) }),
      edit('NoteAdded', { timestamp: 5n }),
      edit('NoteAdded', { leafIndex: 1n }),
      edit('Deposit', { commitment: 5n }),
    ]
    for (const bend of bends) {
      const rpc = new Rpc(async (method, params) => {
        const answer = await chain.transport(method, params)
        return method === 'eth_getLogs' ? bend(answer as Logs) : answer
      }, 100)
      await expect(chain.connect({ rpc }).history()).rejects.toThrow(WalletError)
    }
  })

  it('shows money as waiting when the approvals are missing or wrong', async () => {
    const { chain, pay } = await network()
    const lists = [[], [5n], [5n, 6n]]
    let list: bigint[] | undefined
    const connected = chain.connect({ approvals: async () => list ?? chain.leaves })
    const ana = await WalletSession.create(connected, prover, newPhrase())
    await pay(ana.owner, USDC)
    for (list of lists) {
      expect(await ana.view()).toMatchObject({ balance: USDC, available: 0n })
    }
    list = undefined
    expect(await ana.view()).toMatchObject({ available: USDC })
  })

  it('shows all money as waiting while the list is one approval behind the vault', async () => {
    const { chain, pay } = await network()
    let online: readonly bigint[] = []
    const connected = chain.connect({ approvals: async () => online })
    const ana = await WalletSession.create(connected, prover, newPhrase())
    await pay(ana.owner, USDC)
    online = [...chain.leaves]
    expect(await ana.view()).toMatchObject({ balance: USDC, available: USDC })
    await pay(ana.owner, USDC)
    expect(await ana.view()).toMatchObject({ balance: 2n * USDC, available: 0n })
    online = [...chain.leaves]
    expect(await ana.view()).toMatchObject({ balance: 2n * USDC, available: 2n * USDC })
  })
})

describe('a public exit', () => {
  it('takes the money out of one wallet and leaves the others able to read', async () => {
    const { vault, chain, wallet, pay } = await network()
    const [ana, luis] = [await wallet(), await wallet()]
    for (const { owner } of [ana, luis]) await pay(owner, USDC)
    const [{ nullifier }] = await ana.plan('all')
    const read = vault.history.bind(vault)
    vi.spyOn(vault, 'history').mockImplementation(async () => {
      const { log, ...rest } = await read()
      const fresh = { tx: 'ab'.repeat(32), blockHash: 'ef'.repeat(32) }
      const exit = { ...log[0], kind: 'exit', nullifier } as unknown as ExitEvent
      const all = [...log, { ...exit, height: log.length + 1, ...fresh }]
      return { ...rest, log: all, state: vaultStateOf(Trees.of(all), all) }
    })
    expect(chain.seen).toContain('eth_getLogs')
    expect(await luis.view()).toMatchObject({ balance: USDC, available: USDC })
    expect(await ana.view()).toMatchObject({ balance: 0n, available: 0n })
  })
})

describe('an endpoint that is behind', () => {
  it('recovers from an empty first answer', async () => {
    const { chain, wallet } = await network()
    await wallet()
    let empty = true
    const rpc = new Rpc(async (method, params) => {
      const answer = await chain.transport(method, params)
      return method === 'eth_getLogs' && empty ? [] : answer
    }, 100)
    const mine = chain.connect({ rpc })
    expect(await refusal(mine.history())).toBe('final state')
    empty = false
    expect((await mine.history()).log).toHaveLength(1)
  })

  it('answers for its own block, also when that is older than what was read', async () => {
    const { chain, wallet } = await network()
    await wallet()
    await wallet()
    let last: string | undefined
    const rpc = new Rpc(async (method, params) => {
      const old = method === 'eth_getBlockByNumber' && last && !String(params[0]).startsWith('0x')
      return chain.transport(method, old ? [last, false] : params)
    }, 100)
    const mine = chain.connect({ rpc })
    expect((await mine.history()).log).toHaveLength(2)
    last = '0x1'
    expect((await mine.history()).log).toHaveLength(1)
    last = undefined
    expect((await mine.history()).log).toHaveLength(2)
  })

  it('ignores approvals the vault does not have yet', async () => {
    const { chain, wallet, pay } = await network()
    const ana = await wallet(chain.connect({ approvals: async () => [...chain.leaves, 5n] }))
    await pay(ana.owner, USDC)
    expect(await ana.view()).toMatchObject({ available: USDC })
  })

  it('leaves a withdrawal open until settled blocks show it', async () => {
    const { vault, chain, pay } = await network()
    let settled: number | undefined
    const rpc = new Rpc(async (method, params) => {
      const answer = await chain.transport(method, params)
      if (method !== 'eth_getBlockByNumber' || params[0] !== 'finalized' || !settled) return answer
      return { ...(answer as object), number: '0x' + settled.toString(16) }
    }, 100)
    const finalized = { ...chain.network, readTag: 'finalized' as const }
    const slow = chain.connect({ rpc, network: finalized })
    const ana = await WalletSession.create(slow, prover, newPhrase())
    await pay(ana.owner, USDC)
    settled = (await vault.history()).log.length
    const run = await withdrawAll(ana)
    expect(await fails(run())).toEqual({ unanswered: true })
    expect(vault.paidTo(SHOP)).toBe(USDC)
    settled = undefined
    await run()
    expect(vault.paidTo(SHOP)).toBe(USDC)
  })
})

describe('sending', () => {
  /** A node that says that the transaction `tx` failed. */
  const failed =
    (tx: string) =>
    (real: Transport): Transport =>
    async (method, params) =>
      method === 'eth_getTransactionReceipt' && params[0] === '0x' + tx
        ? { status: '0x0', blockNumber: '0x1' }
        : real(method, params)

  async function ready(
    send: (real: () => Promise<string>) => Promise<string>,
    through: (real: Transport) => Transport = (real) => real
  ) {
    const world = await network()
    const rpc = new Rpc(through(world.chain.transport), 100)
    const sender = {
      send: (call: Parameters<typeof world.chain.send>[0]) => {
        const real = () => world.chain.send(call)
        return started ? send(real) : real()
      },
    }
    let started = false
    const ana = await world.wallet(world.chain.connect({ sender, rpc }))
    await world.pay(ana.owner, 75n * USDC)
    const run = await withdrawAll(ana)
    started = true
    return { ...world, ana, run }
  }

  it('does not call a withdrawal unsent while it can still land', async () => {
    let held: (() => Promise<string>) | undefined
    const { vault, run } = await ready(async (real) => {
      held ??= real
      return 'ab'.repeat(32) // a transaction that waits for a block
    })
    expect(await fails(run())).toEqual({ unanswered: true })
    expect(await fails(run())).toEqual({ unanswered: true })
    await held?.()
    await run()
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })

  it('does not believe a sender who names some other transaction', async () => {
    const { vault, chain, run, wallet } = await ready(async () => {
      const { log } = await vault.history()
      return log[0].tx
    })
    expect(await fails(run())).toEqual({ unanswered: true })
    expect(vault.paidTo(SHOP)).toBe(0n)
    const liar = { send: async () => (await vault.history()).log[0].tx }
    expect(await fails(wallet(chain.connect({ sender: liar })))).toEqual({ unanswered: true })
  })

  it('takes no refusal for final once the call has left', async () => {
    // The sender names a transaction that failed. The person's own is still on its way.
    let held: (() => Promise<string>) | undefined
    const { vault, run } = await ready(
      async (real) => {
        held ??= real
        return 'ef'.repeat(32)
      },
      failed('ef'.repeat(32))
    )
    expect(await fails(run())).toEqual({ unanswered: true })
    await held?.()
    await run()
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })

  it('does not guess when nobody can say why a call failed', async () => {
    const tx = 'ef'.repeat(32)
    let sent = false
    const { vault, run } = await ready(
      async () => {
        sent = true
        return tx
      },
      (real) => {
        const node = failed(tx)(real)
        return async (method, params) => {
          if (sent && method === 'eth_call') throw new ConnectionError()
          return node(method, params)
        }
      }
    )
    expect(await fails(run())).toEqual({ unanswered: true })
    expect(vault.paidTo(SHOP)).toBe(0n)
  })

  it('believes only a sender who says that nothing was sent', async () => {
    const { vault, run } = await ready(async (real) => {
      await real()
      throw new ConnectionError() // the sender lost its own connection, after sending
    })
    await run()
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
    const lost = await ready(async () => {
      throw new ConnectionError()
    })
    expect(await fails(lost.run())).toEqual({ unanswered: true })
  })

  it('knows that nothing was sent when the sender says so', async () => {
    const { run } = await ready(async () => {
      throw new NotSent('busy')
    })
    expect(await fails(run())).toEqual(new NotSent('busy'))
  })

  it('hands over no deposit that the vault would refuse', async () => {
    const { chain, organisation } = await network()
    const sender = { address: PAYER, send: vi.fn(async () => 'ab'.repeat(32)) }
    const { deposit } = SimulatedVault.prototype
    const refused = vi.spyOn(SimulatedVault.prototype, 'deposit')
    refused.mockImplementation(function (this: SimulatedVault, call) {
      return deposit.call(this, { ...call, value: call.value + 1n })
    })
    const ana = await WalletSession.create(chain.connect(), prover, newPhrase())
    const approvals = await ApprovalService.start(chain.connect(), chain.approve, [PAYER])
    const paying = new Organisation(chain.connect({ sender }), prover, approvals, PAYER)
    expect(await refusal(paying.pay(ana.owner, USDC))).toBe('InvalidProof')
    expect(sender.send).not.toHaveBeenCalled()
    refused.mockRestore()
    await organisation.pay(ana.owner, USDC)
  })

  it('finds a withdrawal whose sender never answered', async () => {
    const { vault, run } = await ready(async (real) => {
      await real()
      throw new Error('gone')
    })
    await run()
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })

  it('proves again when the vault moved on between the try and the block', async () => {
    let first = true
    const { vault, run, wallet } = await ready(async (real) => {
      if (first) {
        first = false
        await wallet()
      }
      return real()
    })
    await run()
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })

  it('proves again when the sender says that the call reverted', async () => {
    // The relay's transaction succeeds even when the call inside it fails, so only its word tells.
    for (const inBlock of [true, false]) {
      let first = true
      const { vault, run, wallet } = await ready(async (real) => {
        if (!first) return real()
        first = false
        await wallet() // the vault moves on, and the proof is stale
        throw new CallReverted(inBlock ? (await vault.history()).log[0].tx : undefined)
      })
      await run()
      expect(vault.paidTo(SHOP)).toBe(75n * USDC)
    }
  })

  it('waits for the node to reach the revert before it asks why', async () => {
    const tx = 'ef'.repeat(32)
    let reverted = false
    let looks = 0
    const { vault, run, wallet } = await ready(
      async (real) => {
        if (reverted) return real()
        reverted = true
        await wallet() // the vault moves on, and the proof is stale
        throw new CallReverted(tx)
      },
      (real) => async (method, params) => {
        if (method === 'eth_getTransactionReceipt' && params[0] === '0x' + tx)
          return ++looks > 1 ? { status: '0x1', blockNumber: '0x1' } : null
        // Until then this node would still take the call.
        const call = method === 'eth_call' && callOf((params[0] as { data: string }).data)
        if (reverted && looks < 2 && call && call.name === 'withdraw') return '0x'
        return real(method, params)
      }
    )
    await run()
    expect(vault.paidTo(SHOP)).toBe(75n * USDC)
  })

  it('does not call a withdrawal unsent because the sender says it reverted', async () => {
    const { vault, run } = await ready(async () => {
      throw new CallReverted()
    })
    expect(await fails(run())).toEqual({ unanswered: true })
    expect(vault.paidTo(SHOP)).toBe(0n)
  })

  it('gives up when a call is refused for no reason the vault repeats', async () => {
    const { run } = await ready(async () => {
      throw new Error('unused')
    })
    const { chain, wallet } = await network()
    const tx = 'cd'.repeat(32)
    const rpc = new Rpc(async (method, params) => {
      if (method !== 'eth_getTransactionReceipt') return chain.transport(method, params)
      return { status: '0x0', blockNumber: '0x1' }
    }, 100)
    const stuck = chain.connect({ rpc, sender: { send: async () => tx } })
    expect(await refusal(wallet(stuck))).toBe('reverted')
    expect(await fails(run())).toEqual({ unanswered: true })
  })
})

it('binds everything to one vault', async () => {
  const { chain, vault, wallet, pay } = await network()
  const ana = await wallet()
  await pay(ana.owner, USDC)
  const [part] = await ana.plan('all')
  const { call } = await ana.prove(part, SHOP)
  const others = [{ configId: 'c1'.repeat(32) }, { chain: VAULT.chain + 1n }, { vault: 5n }]
  for (const change of others) {
    const twin: VaultIdentity = { ...VAULT, ...change }
    Object.defineProperty(vault, 'identity', { value: twin, configurable: true })
    expect(await refusal(chain.connect().withdraw(call))).toBe('InvalidProof')
  }
})

it('opens a wallet that was registered although the answer was lost', async () => {
  const { chain, wallet } = await network()
  const send = async (call: Parameters<typeof chain.send>[0]) => {
    await chain.send(call)
    throw new ConnectionError(true)
  }
  const ana = await wallet(chain.connect({ sender: { send } }))
  expect(await chain.connect().viewingKey(ana.owner)).toBeDefined()
  // Nothing got there, so the first error stands.
  const refused = { send: () => Promise.reject(new NotSent('too_large')) }
  await expect(wallet(chain.connect({ sender: refused }))).rejects.toEqual(new NotSent('too_large'))
})

// SPDX-License-Identifier: GPL-3.0-or-later
import {
  type Abi,
  type Hex,
  encodeFunctionData,
  keccak256,
  numberToHex,
  parseAbi,
  parseEther,
} from 'viem'
import { type FunctionRule, createCallFilter } from '../src/calls'
import { Limits } from '../src/limits'
import { Relay, type RelayOptions } from '../src/relay'
import { type Outcome, Rejected, type Sender } from '../src/sender'
import { MemoryStore, type Store } from '../src/store'

/** Neutral examples, unrelated to any vault. A ticket can be used once and a name joins once. */
export const EXAMPLE_ABI: Abi = parseAbi([
  'function useTicket(uint256 ticket, address to, uint256 amount, bytes note)',
  'function join(bytes32 name)',
  'function useTwo(uint256[2] tickets, uint256 amount)',
  'function returnTicket(address to, bytes32 ticket)',
  'function other(uint256 x)',
])

export const TARGET = '0x00000000000000000000000000000000000000aa'
export const RECIPIENT = '0x00000000000000000000000000000000000000bb'

export const RULES: readonly FunctionRule[] = [
  {
    name: 'useTicket',
    once: { ticket: ['ticket'] },
    callsPerMinute: 100,
    quotesPerDay: 1_000,
    callsPerDay: 1_000,
    dayWei: parseEther('1'),
  },
  {
    name: 'join',
    once: { name: ['name'] },
    callsPerMinute: 2,
    quotesPerDay: 1_000,
    callsPerDay: 1_000,
    dayWei: parseEther('0.1'),
  },
  {
    name: 'useTwo',
    once: { ticket: ['tickets.0', 'tickets.1'] },
    callsPerMinute: 100,
    quotesPerDay: 1_000,
    callsPerDay: 1_000,
    dayWei: parseEther('1'),
  },
  {
    name: 'returnTicket',
    once: { ticket: ['ticket'] },
    callsPerMinute: 100,
    quotesPerDay: 1_000,
    callsPerDay: 1_000,
    dayWei: parseEther('1'),
  },
]

export const filter = createCallFilter(TARGET, EXAMPLE_ABI, RULES, 1_000)

export const ticket = (id: bigint, amount = 1n, note: Hex = '0x'): Hex =>
  encodeFunctionData({
    abi: EXAMPLE_ABI,
    functionName: 'useTicket',
    args: [id, RECIPIENT, amount, note],
  })

export const join = (n: number): Hex =>
  encodeFunctionData({
    abi: EXAMPLE_ABI,
    functionName: 'join',
    args: [`0x${n.toString(16).padStart(64, '0')}`],
  })

export const useTwo = (a: bigint, b: bigint): Hex =>
  encodeFunctionData({ abi: EXAMPLE_ABI, functionName: 'useTwo', args: [[a, b], 1n] })

/** Spends the same ticket as `ticket`, through another function and another type. */
export const returnTicket = (id: bigint): Hex =>
  encodeFunctionData({
    abi: EXAMPLE_ABI,
    functionName: 'returnTicket',
    args: [RECIPIENT, numberToHex(id, { size: 32 })],
  })

interface Sent {
  readonly data: Hex
  readonly channel: string
  readonly sequence: bigint
}

/** A chain in memory. Like the EntryPoint, it takes one call for each channel and number. */
export class TestSender implements Sender {
  readonly address = '0x00000000000000000000000000000000000000cc'
  readonly broadcasts: Sent[] = []
  signed = 0
  quotes = 0
  lookups = 0
  readonly signedIds: Hex[] = []
  gas = 100_000n
  maxCost = parseEther('0.01')
  cost = parseEther('0.004')
  success = true
  mines = true
  expires = true
  /** False when the bundler no longer has the receipts. */
  remembers = true
  failBroadcast: Error | undefined
  /** True when a failed broadcast still reached the network. */
  arrives = true
  readonly #sequences = new Map<string, bigint>()
  readonly #pending = new Map<Hex, Sent>()
  readonly #outcomes = new Map<Hex, Outcome>()

  async check() {}

  async sequence(channel: Hex) {
    return this.expires ? (this.#sequences.get(channel) ?? 0n) : undefined
  }

  async quote(data: Hex, channel: Hex, sequence: bigint) {
    this.quotes += 1
    return {
      gas: this.gas,
      maxCost: this.maxCost,
      sign: async () => {
        this.signed += 1
        const sent = { data, channel, sequence }
        const id = keccak256(new TextEncoder().encode(`${this.signed}:${data}`))
        this.signedIds.push(id)
        return {
          id,
          since: 1,
          broadcast: async () => {
            if ((this.#sequences.get(channel) ?? 0n) !== sequence) throw new Rejected()
            if (!this.failBroadcast || this.arrives) {
              this.broadcasts.push(sent)
              this.#pending.set(id, sent)
              if (this.mines) this.mine()
            }
            if (this.failBroadcast) throw this.failBroadcast
          },
        }
      },
    }
  }

  mine() {
    for (const [id, { channel, sequence }] of this.#pending) {
      this.#pending.delete(id)
      if ((this.#sequences.get(channel) ?? 0n) !== sequence) continue
      this.#sequences.set(channel, sequence + 1n)
      this.#outcomes.set(id, { success: this.success, transaction: id, cost: this.cost })
    }
  }

  /** Replaces the last blocks with empty ones. */
  reorg() {
    this.#outcomes.clear()
    this.#sequences.clear()
  }

  async outcome(id: Hex) {
    this.lookups += 1
    return this.remembers ? this.#outcomes.get(id) : undefined
  }

  recoveries = 0

  async recover(id: Hex) {
    this.recoveries += 1
    return this.#outcomes.get(id)
  }

  get landed() {
    return this.#outcomes.size
  }
}

const withCaps = (rules: readonly FunctionRule[], quotesPerDay: number, callsPerDay: number) =>
  rules.map((rule) => ({ ...rule, quotesPerDay, callsPerDay }))

/** The same calls with small daily caps. */
export const cappedFilter = (quotesPerDay: number, callsPerDay: number) =>
  createCallFilter(TARGET, EXAMPLE_ABI, withCaps(RULES, quotesPerDay, callsPerDay), 1_000)

export function setup(
  overrides: Partial<Omit<RelayOptions, 'sender'>> & {
    sender?: TestSender
    requestsPerMinute?: number
    lookupsPerDay?: number
  } = {}
) {
  const clock = { now: Date.UTC(2027, 0, 7, 12) }
  const now = () => clock.now
  const store: Store = overrides.store ?? new MemoryStore(now)
  const sender = overrides.sender ?? new TestSender()
  const limits = new Limits(
    store,
    {
      dayWei: parseEther('1'),
      requestsPerMinute: overrides.requestsPerMinute ?? 1_000,
      lookupsPerDay: overrides.lookupsPerDay ?? 100_000,
    },
    now
  )
  const relay = new Relay({
    sender,
    store,
    limits,
    filter,
    simulate: async () => {},
    maxGas: 1_000_000n,
    waitMs: 0,
    pollMs: 1,
    now,
    ...overrides,
  })
  return { relay, sender, store, limits, clock, now }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// A vault in memory, for the demo and tests. No chain and no money. It checks every proof for
// real and applies the same kind of rules a vault must, but it is not a contract design.
import {
  type AdmitEvent,
  type DepositEvent,
  type EventPosition,
  type KeyEvent,
  type Registration,
  type TransactEvent,
  type VaultConfig,
  type WalletEvent,
  Trees,
  WalletError,
  checkHeader,
  isOperation,
  isSpend,
  outputLeaves,
  rootOf,
  vaultConfig,
  vaultStateOf,
} from '@galeon/wallet-core'
import {
  type Receipt,
  type Vault,
  type WithdrawCall,
  depositContext,
  withdrawContext,
} from './vault.js'
import type { Verify } from './verifier.js'
import type { Proof } from '@galeon/wallet-core'

export interface DepositCall {
  readonly proof: Proof
  readonly funder: bigint
  readonly value: bigint
  readonly envelope: string
  readonly aspEnvelope: string
}

export interface SimulatedVaultOptions {
  readonly config: VaultConfig
  readonly verify: Verify
  /** Seconds since 1970. Defaults to the device clock. */
  readonly now?: () => number
}

type Fields<T> = T extends WalletEvent ? Omit<T, keyof EventPosition> : never

function require(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new WalletError(reason)
}

const random32 = (): string =>
  [...crypto.getRandomValues(new Uint8Array(32))]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')

const signalsOf = (proof: Proof): bigint[] => {
  require(Array.isArray(proof?.publicSignals), 'proof')
  require(proof.publicSignals.every((x) => typeof x === 'string' && /^\d{1,80}$/.test(x)), 'proof')
  return proof.publicSignals.map(BigInt)
}

export class SimulatedVault implements Vault {
  readonly config: VaultConfig
  readonly #verify: Verify
  readonly #now: () => number
  readonly #log: WalletEvent[] = []
  /** Paid out so far, by destination. The money exists only here. */
  readonly #paid = new Map<bigint, bigint>()
  #queue: Promise<unknown> = Promise.resolve()

  constructor(options: SimulatedVaultOptions) {
    this.config = vaultConfig(options.config)
    this.#verify = options.verify
    this.#now = options.now ?? (() => Math.floor(Date.now() / 1000))
  }

  async read(from: number, to: number): Promise<readonly WalletEvent[]> {
    return this.#log.filter((e) => e.height >= from && e.height <= to)
  }

  async tip() {
    return { height: this.#log.length, state: vaultStateOf(Trees.of(this.#log), this.#log) }
  }

  paidTo(destination: bigint): bigint {
    return this.#paid.get(destination) ?? 0n
  }

  register(keys: Registration): Promise<Receipt> {
    return this.#inOrder(async () => {
      const taken = this.#log.some((e) => e.kind === 'key' && e.owner === keys.owner)
      require(!taken, 'registered')
      return this.#emit<KeyEvent>({ kind: 'key', ...keys })
    })
  }

  deposit(call: DepositCall): Promise<Receipt> {
    return this.#inOrder(async () => {
      const { funder, value, envelope, aspEnvelope } = call
      const context = depositContext(this.config, funder, value)
      const token = this.config.token
      const [cm, ...rest] = signalsOf(call.proof)
      require(value > 0n && same(rest, [token, value, context]), 'public signals')
      require(this.#isNew(cm), 'commitment')
      checkHeader(envelope)
      checkHeader(aspEnvelope)
      require(await this.#verify('deposit', call.proof), 'proof')
      return this.#emit<DepositEvent>((at) => ({
        kind: 'deposit',
        funder,
        token,
        value,
        context,
        outputs: this.#leaf(cm, at),
        envelopes: [envelope],
        aspEnvelope,
        publicSignals: call.proof.publicSignals,
      }))
    })
  }

  /** Publishes one approval. `leaf` is `H(label)`. */
  approve(leaf: bigint): Promise<Receipt> {
    return this.#inOrder(async () => this.#emit<AdmitEvent>({ kind: 'admit', leaf }))
  }

  withdraw(call: WithdrawCall): Promise<Receipt> {
    return this.#inOrder(async () => {
      const { destination, amount, envelope } = call
      const context = withdrawContext(this.config, destination, amount)
      const [nullifier, cm, ...rest] = signalsOf(call.proof)
      const spent = this.#log.some((e) => isSpend(e) && e.nullifier === nullifier)
      require(!spent, 'spent')
      const trees = Trees.of(this.#log)
      const roots = [trees.state, trees.keystore, trees.asp].map(rootOf)
      require(same(rest.slice(0, 3), roots), 'old root')
      require(amount > 0n, 'amount')
      require(same(rest.slice(3), [amount, this.config.token, context]), 'public signals')
      require(this.#isNew(cm), 'commitment')
      checkHeader(envelope)
      require(await this.#verify('transact_1x1', call.proof), 'proof')
      const receipt = this.#emit<TransactEvent>((at) => ({
        kind: 'transact_1x1',
        nullifier,
        amountOut: amount,
        context,
        outputs: this.#leaf(cm, at),
        envelopes: [envelope],
        publicSignals: call.proof.publicSignals,
      }))
      this.#paid.set(destination, this.paidTo(destination) + amount)
      return receipt
    })
  }

  #isNew(cm: bigint): boolean {
    return !this.#log.some((e) => isOperation(e) && e.outputs.some((o) => o.cm === cm))
  }

  #leaf(cm: bigint, at: EventPosition) {
    return [{ cm, time: at.time, leaf: outputLeaves(this.#log).length }]
  }

  /** One call at a time, so two calls can't both pass a check that only one should. */
  #inOrder<T>(run: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(run)
    this.#queue = result.catch(() => {})
    return result
  }

  #emit<T extends WalletEvent>(fields: Fields<T> | ((at: EventPosition) => Fields<T>)): Receipt {
    const { chain, vault, version } = this.config
    const at: EventPosition = {
      height: this.#log.length + 1,
      tx: random32(),
      index: 0,
      blockHash: random32(),
      time: BigInt(this.#now()),
      final: true,
      chain,
      vault,
      version,
    }
    const event = { ...at, ...(typeof fields === 'function' ? fields(at) : fields) }
    this.#log.push(event as unknown as WalletEvent)
    return { tx: at.tx, height: at.height }
  }
}

const same = (a: readonly bigint[], b: readonly bigint[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i])

// SPDX-License-Identifier: GPL-3.0-or-later
// A vault in memory, for tests only. No chain and no money. It checks every proof and
// signature for real, against the same formats a deployed vault uses.
import {
  type AdmitEvent,
  type DepositEvent,
  type EventPosition,
  type ExitEvent,
  type KeyEvent,
  type Proof,
  type RegistrationTerms,
  type TransactEvent,
  type VaultIdentity,
  type WalletEvent,
  Trees,
  WalletError,
  checkHeader,
  depositContext,
  isOperation,
  latestKeys,
  outputLeaves,
  registrationSigner,
  rootOf,
  spentNullifiers,
  vaultStateOf,
  withdrawContext,
} from '@galeon/wallet-core'
import {
  type DepositCall,
  type PayingVault,
  type Receipt,
  type ReturnCall,
  type SignKeys,
  type SignedRegistration,
  type VaultHistory,
  type WithdrawCall,
  withdrawTerms,
} from '../../src/vault/vault.js'
import type { Verify } from './verifier.js'

export interface SimulatedVaultOptions {
  readonly identity: VaultIdentity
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

export class SimulatedVault implements PayingVault {
  readonly identity: VaultIdentity
  readonly #verify: Verify
  readonly #now: () => number
  readonly #log: WalletEvent[] = []
  /** Paid out so far, by destination. The money exists only here. */
  readonly #paid = new Map<bigint, bigint>()
  #queue: Promise<unknown> = Promise.resolve()

  constructor(options: SimulatedVaultOptions) {
    this.identity = options.identity
    this.#verify = options.verify
    this.#now = options.now ?? (() => Math.floor(Date.now() / 1000))
  }

  async history(): Promise<VaultHistory> {
    const log = [...this.#log]
    const time = BigInt(this.#now())
    const settled = { height: log.length, time }
    return { log, state: vaultStateOf(Trees.of(log), log), time, asOf: time, settled }
  }

  async viewingKey(owner: bigint): Promise<string | undefined> {
    return latestKeys(this.#log).find((k) => k.owner === owner)?.pub
  }

  /** Nobody has any here. */
  async ether(): Promise<bigint> {
    return 0n
  }

  payeeKey(owner: bigint): Promise<string | undefined> {
    return this.viewingKey(owner)
  }

  /** A copy to try calls on. */
  copy(): SimulatedVault {
    const copy = new SimulatedVault({
      identity: this.identity,
      verify: this.#verify,
      now: this.#now,
    })
    copy.#log.push(...this.#log)
    return copy
  }

  paidTo(destination: bigint): bigint {
    return this.#paid.get(destination) ?? 0n
  }

  async register(owner: bigint, sign: SignKeys): Promise<Receipt> {
    const deadline = BigInt(this.#now() + 600)
    const terms = { keystore: this.identity.vault, nonce: 0n, deadline }
    const signed = await sign(terms)
    require(signed.keys.owner === owner, 'owner')
    return this.registerSigned(terms, signed)
  }

  registerSigned(terms: RegistrationTerms, signed: SignedRegistration): Promise<Receipt> {
    return this.#inOrder(async () => {
      const { keys, signature } = signed
      require(this.#inTime(terms), 'deadline')
      require(terms.keystore === this.identity.vault && terms.nonce === 0n, 'signature')
      const signer = registrationSigner(this.identity, keys, terms, signature)
      require(signer === keys.owner, 'signature')
      const taken = this.#log.some((e) => e.kind === 'key' && e.owner === keys.owner)
      require(!taken, 'registered')
      return this.#emit<KeyEvent>({ kind: 'key', ...keys })
    })
  }

  deposit(call: DepositCall): Promise<Receipt> {
    return this.#inOrder(async () => {
      const { funder, value, envelope, aspEnvelope } = call
      const { context } = depositContext(this.identity, call)
      const token = this.identity.token
      const [cm, ...rest] = signalsOf(call.proof)
      require(this.#inTime(call), 'deadline')
      require(call.fee === 0n && call.feeRecipient === 0n, 'fee')
      require(value > 0n, 'amount')
      require(call.commitment === cm && same(rest, [token, value, context]), 'public signals')
      require(this.#isNew(cm), 'commitment')
      checkHeader(envelope)
      checkHeader(aspEnvelope)
      require(await this.#verify('deposit', call.proof), 'proof')
      return this.#emit<DepositEvent>(
        (at) => ({
          kind: 'deposit',
          funder,
          token,
          value,
          context,
          outputs: this.#leaf(cm, at),
          envelopes: [envelope],
          aspEnvelope,
          publicSignals: call.proof.publicSignals,
        }),
        call.deadline
      )
    })
  }

  /** Publishes one approval. `leaf` is `H(label)`. */
  approve(leaf: bigint): Promise<Receipt> {
    return this.#inOrder(async () => this.#emit<AdmitEvent>({ kind: 'admit', leaf }))
  }

  withdraw(call: WithdrawCall): Promise<Receipt> {
    return this.#inOrder(async () => {
      const { destination, amount, envelope } = call
      const context = withdrawContext(this.identity, withdrawTerms(call))
      const [nullifier, cm, ...rest] = signalsOf(call.proof)
      require(!spentNullifiers(this.#log).includes(nullifier), 'spent')
      require(this.#inTime(call), 'deadline')
      const trees = Trees.of(this.#log)
      const roots = [trees.state, trees.keystore, trees.asp].map(rootOf)
      require(same(rest.slice(0, 3), roots), 'old root')
      require(amount > 0n, 'amount')
      require(same(rest.slice(3), [amount, this.identity.token, context]), 'public signals')
      require(this.#isNew(cm), 'commitment')
      checkHeader(envelope)
      require(await this.#verify('transact_1x1', call.proof), 'proof')
      const receipt = this.#emit<TransactEvent>(
        (at) => ({
          kind: 'transact_1x1',
          nullifier,
          amountOut: amount,
          context,
          outputs: this.#leaf(cm, at),
          envelopes: [envelope],
          publicSignals: call.proof.publicSignals,
        }),
        call.deadline
      )
      this.#paid.set(destination, this.paidTo(destination) + amount)
      return receipt
    })
  }

  publicReturn({ terms, ...call }: ReturnCall): Promise<Receipt> {
    return this.#inOrder(async () => {
      const { owner, value, commitment, label, keystoreRoot } = terms
      const [nullifier, ...rest] = signalsOf(call.proof)
      require(!spentNullifiers(this.#log).includes(nullifier), 'spent')
      require(this.#inTime(terms), 'deadline')
      require(terms.fee === 0n && terms.feeRecipient === 0n, 'fee')
      const said = [commitment, keystoreRoot, owner, value, this.identity.token, label]
      require(call.nullifier === nullifier && same(rest, said), 'public signals')
      require(!this.#isNew(commitment), 'note')
      // Any keystore the vault ever had will do.
      const log = this.#log
      const known = log.flatMap((e, i) =>
        e.kind === 'key' ? [rootOf(Trees.of(log.slice(0, i + 1)).keystore)] : []
      )
      require(known.includes(keystoreRoot), 'old root')
      require(await this.#verify('ragequit', call.proof), 'proof')
      const receipt = this.#emit<ExitEvent>({ kind: 'exit', nullifier }, terms.deadline)
      this.#paid.set(owner, this.paidTo(owner) + value)
      return receipt
    })
  }

  #inTime({ deadline }: { readonly deadline: bigint }): boolean {
    return BigInt(this.#now()) < deadline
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

  /** Checks `deadline` with the event's own time: checking a proof can take longer than it allows. */
  #emit<T extends WalletEvent>(
    fields: Fields<T> | ((at: EventPosition) => Fields<T>),
    deadline?: bigint
  ): Receipt {
    const time = BigInt(this.#now())
    require(deadline === undefined || time < deadline, 'deadline')
    const { chain, vault, version } = this.identity
    const at: EventPosition = {
      height: this.#log.length + 1,
      tx: random32(),
      index: 0,
      blockHash: random32(),
      time,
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

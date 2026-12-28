// SPDX-License-Identifier: GPL-3.0-or-later
// One call, from calldata to transaction hash, without paying twice for the same thing.
import type { Hex } from 'viem'
import type { AllowedCall } from './calls'
import { RelayError } from './errors'
import type { Hold, Limits } from './limits'
import { type Outcome, Rejected, type Sender, type Signed } from './sender'
import type { Store } from './store'

export interface Result {
  /** `expired` means that it never reached a block and may be sent again. */
  readonly status: 'done' | 'reverted' | 'pending' | 'expired'
  readonly id: Hex
  readonly transaction?: Hex
}

export interface RelayOptions {
  readonly sender: Sender
  readonly store: Store
  readonly limits: Limits
  readonly filter: (data: Hex) => AllowedCall
  /** Fails if the call would revert. */
  readonly simulate: (data: Hex) => Promise<void>
  readonly maxGas: bigint
  /** How long an answer may wait for the block. */
  readonly waitMs: number
  readonly pollMs?: number
  readonly now?: () => number
}

/** A call that reached a block and had no effect. */
interface Revert {
  readonly id: Hex
  readonly channel: Hex
}

/** What was last sent for one spendable thing. */
interface SpendRecord {
  readonly id: Hex
  readonly digest: Hex
  readonly reverted: readonly Revert[]
}

/** What is needed to follow one call, whichever instance sent it. */
interface CallRecord {
  readonly at: number
  readonly since: number
  readonly hold: Hold
  /** Its place in the chain's count. */
  readonly channel: Hex
  readonly sequence: string
  /** The bundler refused it, so it was never sent. */
  readonly refused?: boolean
  readonly outcome?: { success: boolean; transaction: Hex }
}

interface Attempt {
  /** For each thing that the call spends. */
  readonly reverted: readonly (readonly Revert[])[]
  readonly sequence: bigint
}

const RECORD_TTL = 365 * 86_400
/** Longer than a request may take, so a lock doesn't end under a call that is still working. */
const LOCK_TTL = 180
const SEND_WITHIN_MS = 90_000
/** Pimlico's sponsorship lasts 10 minutes, so an operation can't land after this. */
export const EXPIRES_MS = 15 * 60_000
/** A call can revert after a good simulation, so the next one for the same thing gets a chance. */
export const MAX_REVERTS = 3

export class Relay {
  readonly #now: () => number

  constructor(private readonly options: RelayOptions) {
    this.#now = options.now ?? Date.now
  }

  async status(id: Hex): Promise<Result> {
    await this.options.limits.request('status')
    const result = await this.#follow(id)
    if (!result) throw new RelayError('not_found')
    return result
  }

  async send(data: Hex): Promise<Result> {
    const { filter, limits, simulate } = this.options
    const call = filter(data)
    await limits.request('send')
    // Both come before the lock, so a call that can't work never holds back one that can.
    const known = await this.#earlier(call)
    if ('status' in known) return known
    try {
      await simulate(call.data)
    } catch (error) {
      // A copy of this call may have landed meanwhile, and then this one reverts because of it.
      const landed = await this.#earlier(call)
      if ('status' in landed) return landed
      throw error
    }

    const unlock = await this.#lock(call.onceKeys)
    let id: Hex
    try {
      const started = this.#now()
      const attempt = await this.#earlier(call)
      if ('status' in attempt) return attempt
      id = await this.#pay(call, attempt, started)
    } finally {
      await unlock()
    }
    return this.#wait(id)
  }

  /** Locks everything that the call spends, or nothing. */
  async #lock(onceKeys: readonly Hex[]): Promise<() => Promise<void>> {
    const { store } = this.options
    const owner = crypto.randomUUID()
    const taken: string[] = []
    const unlock = async () => {
      for (const key of taken) await store.deleteIf(key, owner).catch(() => {})
    }
    try {
      for (const onceKey of onceKeys) {
        const key = `lock:${onceKey}`
        // Listed first, so a lock whose answer is lost is released too.
        taken.push(key)
        if (!(await store.set(key, owner, LOCK_TTL, true))) throw new RelayError('in_progress')
      }
    } catch (error) {
      await unlock()
      throw error
    }
    return unlock
  }

  /**
   * Looks up a call that this relay sent, saves how it ended and settles its money. Undefined for
   * any other hash, so the relay can't be used to query strangers' operations.
   */
  async #follow(id: Hex): Promise<Result | undefined> {
    const { store, sender, limits } = this.options
    const saved = await store.get(`id:${id}`)
    if (saved === null) return undefined
    const record = JSON.parse(saved) as CallRecord
    if (record.outcome) return this.#result(id, record.outcome)
    if (record.refused) return { status: 'expired', id }
    const late = this.#now() - record.at > EXPIRES_MS
    const outcome =
      (await sender.outcome(id)) ?? (late ? await this.#recover(id, record) : undefined)
    if (!outcome) {
      if (!late || !sender.expires) return { status: 'pending', id }
      await limits.settle(id, record.hold, 0n)
      return { status: 'expired', id }
    }
    const { success, transaction } = outcome
    // The call is in a block, so a store that fails here must not hide it. The next lookup tries again.
    try {
      await limits.settle(id, record.hold, outcome.cost)
      // Not saved while it is recent, because the chain can still replace the last blocks.
      const ended: CallRecord = { ...record, outcome: { success, transaction } }
      if (late) await store.set(`id:${id}`, JSON.stringify(ended), RECORD_TTL)
    } catch {
      // Nothing to add: the answer below is right either way.
    }
    return this.#result(id, outcome)
  }

  /** Bundlers forget receipts, and the chain doesn't. */
  async #recover(id: Hex, { channel, sequence, since }: CallRecord): Promise<Outcome | undefined> {
    const { sender } = this.options
    const count = await sender.sequence(channel)
    // Its number is still free, so it never landed and there is nothing to search for.
    if (count !== undefined && count <= BigInt(sequence)) return undefined
    return sender.recover(id, since)
  }

  #result(id: Hex, { success, transaction }: Pick<Outcome, 'success' | 'transaction'>): Result {
    return { status: success ? 'done' : 'reverted', id, transaction }
  }

  /** The answer to a call that was sent before, or what a new attempt starts from. */
  async #earlier(call: AllowedCall): Promise<Result | Attempt> {
    const { sender, store } = this.options
    const [count, ...saved] = await Promise.all([
      sender.sequence(call.channel),
      ...call.onceKeys.map((key) => store.get(`once:${key}`)),
    ])
    const reverted: Revert[][] = []
    for (const text of saved) {
      const record = text === null ? undefined : (JSON.parse(text) as SpendRecord)
      const own = [...(record?.reverted ?? [])]
      reverted.push(own)
      if (!record) continue
      const result = await this.#follow(record.id)
      if (result?.status === 'expired') continue
      if (result?.status === 'reverted') {
        own.push(await this.#provenRevert(record.id))
        continue
      }
      if (result && record.digest === call.digest) return result
      throw new RelayError(result?.status === 'pending' ? 'in_progress' : 'already_sent')
    }
    if (reverted.some((own) => own.length >= MAX_REVERTS)) throw new RelayError('too_many_reverts')
    // The chain has a call that the store has forgotten, and it may have worked.
    const here = reverted.flat().filter(({ channel }) => channel === call.channel)
    if ((count ?? 0n) > BigInt(new Set(here.map(({ id }) => id)).size))
      throw new RelayError('already_sent')
    return { reverted, sequence: count ?? 0n }
  }

  /**
   * Only the chain can prove that a call had no effect, so the bundler's word isn't enough to pay
   * again. A call that reverts undoes everything it did.
   */
  async #provenRevert(id: Hex): Promise<Revert> {
    const { store, sender } = this.options
    const saved = await store.get(`id:${id}`)
    if (saved === null) throw new RelayError('already_sent')
    const { since, channel } = JSON.parse(saved) as CallRecord
    const outcome = await sender.recover(id, since)
    if (!outcome) throw new RelayError('in_progress')
    if (outcome.success) throw new RelayError('already_sent')
    return { id, channel }
  }

  async #pay(call: AllowedCall, attempt: Attempt, started: number): Promise<Hex> {
    const { sender, limits, store, maxGas } = this.options
    const quote = await sender.quote(call.data, call.channel, attempt.sequence)
    if (quote.gas > maxGas) throw new RelayError('too_much_gas')
    const hold = await limits.reserve(call.rule, quote.maxCost)

    const keys = call.onceKeys.map((key) => `once:${key}`)
    let previous: (string | null)[]
    let signed: Signed
    try {
      previous = await Promise.all(keys.map((key) => store.get(key)))
      signed = await quote.sign()
      if (this.#now() - started > SEND_WITHIN_MS) throw new RelayError('unavailable')
    } catch (error) {
      await limits.settle(crypto.randomUUID(), hold, 0n)
      throw error
    }

    const { id, since } = signed
    const record: CallRecord = {
      at: this.#now(),
      since,
      hold,
      channel: call.channel,
      sequence: String(attempt.sequence),
    }
    const undo = () => this.#undo(id, record, keys, previous)
    try {
      // Saved before sending. If the answer is lost, the hash still leads to the call.
      await store.set(`id:${id}`, JSON.stringify(record), RECORD_TTL)
      for (const [i, key] of keys.entries()) {
        const spend: SpendRecord = { id, digest: call.digest, reverted: attempt.reverted[i] ?? [] }
        await store.set(key, JSON.stringify(spend), RECORD_TTL)
      }
    } catch (error) {
      await undo()
      throw error
    }
    try {
      await signed.broadcast()
    } catch (error) {
      // Without a clear answer it may have been sent. Its money stays held and it reads as pending.
      if (!(error instanceof Rejected)) return id
      await undo()
      throw new RelayError('sponsor_refused', 'bundler')
    }
    return id
  }

  /** Forgets a call that was never sent. Each step is tried even if another one fails. */
  async #undo(
    id: Hex,
    record: CallRecord,
    keys: readonly string[],
    previous: readonly (string | null)[]
  ): Promise<void> {
    const { limits, store } = this.options
    // A copy may already have this hash, so it keeps an answer.
    const refused: CallRecord = { ...record, refused: true }
    await Promise.allSettled([
      limits.settle(id, record.hold, 0n),
      store.set(`id:${id}`, JSON.stringify(refused), RECORD_TTL),
      ...keys.map((key, i) => {
        const before = previous[i]
        return before ? store.set(key, before, RECORD_TTL) : store.delete(key)
      }),
    ])
  }

  async #wait(id: Hex): Promise<Result> {
    const { waitMs, pollMs = 1_000 } = this.options
    const until = this.#now() + waitMs
    for (;;) {
      const result = await this.#follow(id).catch(() => undefined)
      if (result && result.status !== 'pending') return result
      if (this.#now() >= until) return { status: 'pending', id }
      await new Promise((resolve) => setTimeout(resolve, pollMs))
    }
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// One call, from calldata to transaction hash, without paying twice for the same thing.
import type { Hex } from 'viem'
import type { AllowedCall } from './calls'
import { RelayError } from './errors'
import type { Limits } from './limits'
import type { Attempt, CallRecord, Ended, Revert, SpendRecord } from './records'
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

const RECORD_TTL = 365 * 86_400
/** Longer than a request may take, so a lock doesn't end under a call that is still working. */
const LOCK_TTL = 180
const SEND_WITHIN_MS = 90_000
/** Pimlico's sponsorship lasts 10 minutes, so an operation can't land after this. */
export const EXPIRES_MS = 15 * 60_000
/** How long a call refused for its gas is remembered. */
const REFUSED_TTL = 600
const SETTLED_MS = 86_400_000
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
    const { filter, limits, simulate, store } = this.options
    const call = filter(data)
    await limits.request('send')
    // Both come before the lock, so a call that can't work never holds back one that can.
    const known = await this.#earlier(call)
    if ('status' in known) return known
    // Its gas was priced a moment ago, so there is no need to ask and pay for the answer again.
    if (await store.get(`gas:${call.digest}`)) throw new RelayError('too_much_gas')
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
    if (record.outcome && record.final) return this.#result(id, record.outcome)
    if (record.refused) return { status: 'expired', id }
    const late = this.#now() - record.at > EXPIRES_MS
    const outcome =
      (await this.#lookUp(id, record, late)) ?? (late ? await this.#recover(id, record) : undefined)
    if (!outcome) {
      if (!late || !sender.expires) return { status: 'pending', id }
      await limits.settle(id, record.hold, 0n)
      return { status: 'expired', id }
    }
    // The call is in a block, so a store that fails here must not hide it. The next lookup tries again.
    try {
      await limits.settle(id, record.hold, outcome.cost)
      await this.#saveOutcome(id, record, outcome, late)
    } catch {
      // Nothing to add: the answer below is right either way.
    }
    return this.#result(id, outcome)
  }

  /** Asks the bundler, and once the lookups of the day are used up, the chain itself. */
  async #lookUp(id: Hex, record: CallRecord, late: boolean): Promise<Outcome | undefined> {
    const { sender, limits } = this.options
    if (await limits.lookup()) return sender.outcome(id)
    // An old call goes to the chain next in any case, with what was saved about it.
    return late ? undefined : sender.recover(id, record.since)
  }

  /** Bundlers and nodes forget old calls, so what they showed is kept, with the proof of a revert. */
  async #saveOutcome(id: Hex, record: CallRecord, outcome: Outcome, late: boolean): Promise<void> {
    const { store, sender } = this.options
    const { success, transaction, cost } = outcome
    const known = record.outcome?.transaction === transaction ? record.outcome : undefined
    const shown = success
      ? undefined
      : await sender.recover(id, record.since).catch(() => undefined)
    const proven = !success && (shown ? !shown.success : Boolean(known?.proven))
    const final = late && (success || shown?.success === false || (proven && this.#old(record)))
    if (known && !final && known.success === success && Boolean(known.proven) === proven) return
    const ended: Ended = { success, transaction, cost: String(cost), proven }
    await store.set(`id:${id}`, JSON.stringify({ ...record, outcome: ended, final }), RECORD_TTL)
  }

  /** Old enough that no reorg can change it, so a saved outcome stands on its own. */
  #old(record: CallRecord): boolean {
    return this.#now() - record.at > SETTLED_MS
  }

  /** How a call ended, when the bundler no longer knows it. */
  async #recover(id: Hex, record: CallRecord): Promise<Outcome | undefined> {
    const { sender } = this.options
    const count = await sender.sequence(record.channel)
    if (count === undefined) return sender.recover(id, record.since)
    // Its number is still free, so it never landed and there is nothing to search for.
    if (count <= BigInt(record.sequence)) return undefined
    // The chain goes first. A saved outcome only fills in for logs that the node has dropped.
    const kept = this.#old(record) ? record.outcome : undefined
    const found = await sender.recover(id, record.since).catch((error: unknown) => {
      if (!kept) throw error
      return undefined
    })
    return found ?? (kept && { ...kept, cost: BigInt(kept.cost) })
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
    const record = JSON.parse(saved) as CallRecord
    const { since, channel, outcome: ended } = record
    if (ended?.proven && (record.final || this.#old(record))) return { id, channel }
    const outcome = await sender.recover(id, since)
    if (!outcome) throw new RelayError('in_progress')
    if (outcome.success) throw new RelayError('already_sent')
    return { id, channel }
  }

  async #pay(call: AllowedCall, attempt: Attempt, started: number): Promise<Hex> {
    const { sender, limits, store, maxGas } = this.options
    await limits.quote(call.rule)
    const quote = await sender.quote(call.data, call.channel, attempt.sequence)
    if (quote.gas > maxGas) {
      await store.set(`gas:${call.digest}`, '1', REFUSED_TTL)
      throw new RelayError('too_much_gas')
    }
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

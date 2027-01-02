// SPDX-License-Identifier: GPL-3.0-or-later
// Follows the vault and publishes its history. What was published stays until the next one has been
// compared with the vault, whatever goes wrong meanwhile.
import { join } from 'node:path'
import {
  type PieceRef,
  type PublicState,
  type VaultIdentity,
  WalletError,
  encodeEvents,
  PIECE_EVENTS,
  tailName,
} from '@galeon/wallet-core'
import { Checker } from './checker.js'
import type { Config } from './config.js'
import { Disk } from './disk.js'
import {
  ChangedError,
  type Draft,
  Follower,
  TooFarError,
  type Reading,
  draftOf,
  emptyDraft,
} from './follower.js'
import { type Published, fromDisk, load, refOf, save } from './published.js'
import { type Block, ConnectionError, Rpc, type Transport, galeonVault } from './vault.js'

/** How long a file stays after a newer history left it out, for whoever is still reading. */
export const KEPT_MS = 15 * 60_000
/** Longest wait after failures. */
const LONGEST_WAIT_MS = 10 * 60_000
/** A history older than this is no longer `ok` in the health check. */
const OLD_SECONDS = 600

export interface Health {
  readonly ok: boolean
  /** The last block that is published, or `null` before the first one. */
  readonly block: number | null
  readonly blocksBehind: number | null
  readonly secondsBehind: number | null
}

export interface ServiceOptions {
  readonly config: Pick<
    Config,
    'chain' | 'vault' | 'folder' | 'logRange' | 'blocksBehind' | 'pollMs'
  >
  readonly transport: Transport
  readonly log: (line: string) => void
  /** Milliseconds, as `Date.now`. */
  readonly now?: () => number
}

/** What went wrong, in fixed words: an error's own message can have the node's address in it. */
function reasonOf(err: unknown): string {
  if (err instanceof ConnectionError) return 'no answer from the node'
  if (err instanceof ChangedError || err instanceof TooFarError) return err.message
  if (err instanceof WalletError) return `it doesn't match the vault (${err.reason})`
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^E[A-Z]+$/.test(code)
    ? `the disk failed (${code})`
    : 'an error'
}

type Named = Pick<Draft, 'id' | 'startBlock'>
const sameVault = (a: Named, b: Named): boolean =>
  a.startBlock === b.startBlock &&
  (['chain', 'vault', 'token', 'version', 'configId'] as const).every((x) => a.id[x] === b.id[x])

export class Service {
  readonly disk: Disk
  readonly #options: ServiceOptions
  readonly #rpc: Rpc
  readonly #follower: Follower
  readonly #checker: Checker
  readonly #stop = new AbortController()
  #published: Published | undefined
  /** Files of earlier histories, and until when they stay. */
  readonly #old = new Map<string, { readonly piece: PieceRef; readonly until: number }>()
  #draft: Draft | undefined
  #latest: Block | undefined
  /** Readings in a row that contradicted the vault or the chain. */
  #contradictions = 0
  #failures = 0
  #said = ''

  constructor(options: ServiceOptions) {
    const { config, transport } = options
    this.#options = options
    const vault = '0x' + config.vault.toString(16).padStart(40, '0')
    this.disk = new Disk(join(config.folder, String(config.chain), vault))
    this.#rpc = new Rpc(transport, config.logRange).until(this.#stop.signal)
    this.#follower = new Follower(this.#rpc, this.disk, config.blocksBehind)
    this.#checker = new Checker(fromDisk(this.disk))
  }

  /** Serves what an earlier run left, before the node is asked anything. */
  async open(): Promise<void> {
    const { chain, vault } = this.#options.config
    await this.disk.open()
    this.#published = await load(this.disk, chain, vault)
    if (this.#published) this.#draft = await draftOf(this.disk, this.#published)
  }

  /** The text of `head.json`, if there is a history. */
  get head(): string | undefined {
    return this.#published?.text
  }

  /** A file that a current or recent head names. */
  file(name: string): PieceRef | undefined {
    const current = this.#published?.files.get(name)
    if (current) return current
    const old = this.#old.get(name)
    return old && old.until > this.#now() ? old.piece : undefined
  }

  get health(): Health {
    if (!this.#published) return { ok: false, block: null, blocksBehind: null, secondsBehind: null }
    const { head, time } = this.#published
    const { number: block } = head.block
    const secondsBehind = Math.max(0, Math.floor(this.#now() / 1000) - time)
    const blocksBehind = this.#latest ? Math.max(0, this.#latest.number - block) : null
    return { ok: secondsBehind <= OLD_SECONDS, block, blocksBehind, secondsBehind }
  }

  /** Follows the vault until `stop`. */
  async run(): Promise<void> {
    const { signal } = this.#stop
    while (!signal.aborted) {
      await this.poll()
      const wait = this.#options.config.pollMs * 2 ** Math.min(this.#failures, 10)
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', done)
          resolve()
        }
        const timer = setTimeout(
          done,
          Math.min(wait, Math.max(LONGEST_WAIT_MS, this.#options.config.pollMs))
        )
        signal.addEventListener('abort', done)
        if (signal.aborted) done()
      })
    }
  }

  stop(): void {
    this.#stop.abort()
  }

  /** Reads what is new and publishes it. Gives whether what it serves is now the vault's latest. */
  async poll(): Promise<boolean> {
    try {
      this.#latest = await this.#rpc.block('latest')
      const said = await this.#identity()
      const draft = (this.#draft ??= emptyDraft(said.id, said.startBlock))
      if (!sameVault(draft, said)) throw new ChangedError('the vault says it is another one')
      const reading = await this.#follower.read(draft, this.#latest)
      if (!this.#has(draft, reading)) await this.#publish(draft, reading)
      this.#failures = this.#contradictions = 0
      const { head } = this.#published as Published
      const events = head.full.length * PIECE_EVENTS + (head.tail?.count ?? 0)
      this.#say(`serving ${events} events`, ` up to block ${head.block.number}`)
      return true
    } catch (err) {
      this.#failures++
      if (err instanceof WalletError || err instanceof ChangedError) await this.#stepBack()
      if (!this.#stop.signal.aborted) this.#say(`nothing new published: ${reasonOf(err)}`)
      return false
    }
  }

  /** Whether this very history is published already. */
  #has(draft: Draft, { at }: Reading): boolean {
    if (!this.#published) return false
    const { id, head } = this.#published
    const same = head.block.hash === at.hash && head.full.length === draft.full.length
    return same && sameVault(draft, { id, startBlock: head.startBlock })
  }

  /**
   * After a contradiction nobody knows which part was wrong. First it goes back to what matched the
   * vault before, and if that doesn't help either, to the start. What is published stays.
   */
  async #stepBack(): Promise<void> {
    const first = this.#contradictions++ === 0
    const before = first ? this.#published : undefined
    this.#draft = before && (await draftOf(this.disk, before).catch(() => undefined))
  }

  /**
   * Which vault this is, as it says itself. Nothing in the summary would show a wrong answer, so each
   * poll asks again. A reader compares it with its own settings.
   */
  async #identity(): Promise<Named> {
    const { chain, vault } = this.#options.config
    const { settings } = galeonVault
    const answer = await this.#rpc.transport('eth_chainId', [])
    if (answer !== '0x' + chain.toString(16)) throw new ConnectionError()
    const ask = async <T>({ encode, decode }: { encode(): string; decode(x: string): T }) =>
      decode(await this.#rpc.read({ to: vault, data: encode() }))
    const [token, version, configId, startBlock] = await Promise.all([
      ask(settings.token),
      ask(settings.version),
      ask(settings.configId),
      ask(settings.deploymentBlock),
    ])
    const id: VaultIdentity = { chain: BigInt(chain), vault, token, version, configId }
    return { id, startBlock }
  }

  async #publish(draft: Draft, { at, after }: Reading): Promise<void> {
    const { id, startBlock, leaves: leaf } = draft
    const [full, compact] = [[...draft.full], [...draft.compact]]
    let tail: PieceRef | null = null
    if (after.length) {
      const bytes = encodeEvents(id, { first: full.length * PIECE_EVENTS, leaf, events: after })
      tail = refOf(bytes, after.length)
      await this.disk.write(tailName(tail), bytes)
    }
    const block = { number: at.number, hash: at.hash }
    const head = { block, startBlock, full, compact, tail }
    await this.#checker.check(id, head, await this.#summary(at))
    const before = this.#published
    const settledInTail = draft.rest.length
    const next = { id, head, time: Number(at.time), settled: draft.settled, settledInTail }
    this.#published = await save(this.disk, next)
    await this.#clean(before)
  }

  /** The vault's own account of itself at a block. */
  async #summary(at: Block): Promise<PublicState> {
    const { summary } = galeonVault
    const { vault } = this.#options.config
    const s = summary.decode(await this.#rpc.read({ to: vault, data: summary.encode() }, at))
    return {
      keystore: s.keystore,
      state: s.state,
      nullifiers: { count: s.spentCount, running: s.spentHash },
      deliveries: { count: s.state.size, running: s.deliveredHash },
    }
  }

  /** Lets go of files that nobody needs. Keeps the last ones for whoever is still reading. */
  async #clean(before: Published | undefined): Promise<void> {
    const current = (this.#published as Published).files
    const now = this.#now()
    for (const [name, piece] of before?.files ?? []) {
      if (!current.has(name)) this.#old.set(name, { piece, until: now + KEPT_MS })
    }
    for (const [name, { until }] of this.#old) if (until <= now) this.#old.delete(name)
    // The history is out already, so a file that can't be deleted now can wait.
    await this.disk.keepOnly(new Set([...current.keys(), ...this.#old.keys()])).catch(() => {})
  }

  #now(): number {
    return (this.#options.now ?? Date.now)()
  }

  /** Says each thing once, until something else happens. */
  #say(what: string, detail = ''): void {
    if (what === this.#said) return
    this.#said = what
    this.#options.log(`history: ${what}${detail}`)
  }
}

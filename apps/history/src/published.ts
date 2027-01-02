// SPDX-License-Identifier: GPL-3.0-or-later
// What the service serves, and the one file that says so. Renaming that file publishes a history.
import { createHash } from 'node:crypto'
import {
  type FetchPiece,
  type HistoryHead,
  type PieceRef,
  type VaultIdentity,
  formatHistoryHead,
  getPiece,
  parseHistoryHead,
  pieceName,
  tailName,
  vaultConfig,
} from '@galeon/wallet-core'
import type { Disk } from './disk.js'

/** A block that can't change any more. */
export interface Settled {
  readonly number: number
  /** 32 bytes in hex, without `0x`. */
  readonly hash: string
}

export interface Published {
  readonly id: VaultIdentity
  readonly head: HistoryHead
  /** The bytes of `head.json`. */
  readonly text: string
  /** Time of the head's block, in seconds. */
  readonly time: number
  /** The last settled block that was read, if any, and how many of the tail's events it covers. */
  readonly settled: Settled | null
  readonly settledInTail: number
  /** Every file that the head names. */
  readonly files: ReadonlyMap<string, PieceRef>
}

const FILE = 'state.json'

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

export const refOf = (bytes: Uint8Array, count: number): PieceRef => ({
  sha256: sha256(bytes),
  length: bytes.length,
  count,
})

/** Every file that a head names. */
export function filesOf({ full, compact, tail }: HistoryHead): Map<string, PieceRef> {
  const files = new Map([...full, ...compact].map((piece) => [pieceName(piece), piece]))
  if (tail) files.set(tailName(tail), tail)
  return files
}

export const fromDisk =
  (disk: Disk): FetchPiece =>
  (name) =>
    disk.read(name)

export async function save(
  disk: Disk,
  published: Omit<Published, 'text' | 'files'>
): Promise<Published> {
  const { id, head, time, settled, settledInTail } = published
  const text = formatHistoryHead(id, head)
  // A head that a wallet would refuse is never published.
  parseHistoryHead(text, id, head.startBlock)
  await disk.write(FILE, JSON.stringify({ head: text, time, settled, settledInTail }))
  return { ...published, text, files: filesOf(head) }
}

/**
 * What an earlier run published, if all of its files are still whole and about this vault. Any other
 * answer is `undefined`, and the service reads the chain from the start.
 */
export async function load(
  disk: Disk,
  chain: number,
  vault: bigint
): Promise<Published | undefined> {
  try {
    const saved = JSON.parse(Buffer.from(await disk.read(FILE)).toString()) as Omit<
      Published,
      'id' | 'head' | 'text' | 'files'
    > & { readonly head: string }
    const { head: text, time, settled, settledInTail } = saved
    const said = JSON.parse(text) as Record<string, string | number>
    const config = vaultConfig({
      chain: BigInt(chain),
      vault,
      token: BigInt(said.token),
      version: BigInt(said.version),
    })
    const id = { ...config, configId: String(said.configId) }
    const head = parseHistoryHead(text, id, Number(said.startBlock))
    const counts = Number.isSafeInteger(time) && Number.isSafeInteger(settledInTail)
    const block = settled === null || Number.isSafeInteger(settled.number)
    if (!counts || !block) return undefined
    const files = filesOf(head)
    for (const [name, piece] of files) await getPiece(fromDisk(disk), name, piece)
    return { id, head, text, time, settled, settledInTail, files }
  } catch {
    return undefined
  }
}

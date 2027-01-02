// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type HistoryHead, parseHistoryHead, readHistory } from '@galeon/wallet-core'
import { onTestFinished } from 'vitest'
import { all } from '../../../packages/wallet-core/test/history-files.js'
import { fromDisk } from '../src/published.js'
import { Service } from '../src/service.js'
import { START, TIME, type TestChain } from './chain.js'

export { all }

export async function temporary(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'galeon-history-'))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  return folder
}

export interface Running {
  readonly service: Service
  readonly lines: string[]
  /** Moves the service's clock. */
  clock: { ms: number }
}

export async function serviceOver(
  chain: TestChain,
  folder: string,
  change: { logRange?: number; blocksBehind?: number; pollMs?: number } = {}
): Promise<Running> {
  const lines: string[] = []
  const clock = { ms: (TIME + 2 * chain.latest) * 1000 }
  const service = new Service({
    config: {
      ...{ chain: Number(chain.id.chain), vault: chain.id.vault, folder },
      ...{ logRange: 1_000, blocksBehind: 0, pollMs: 1, ...change },
    },
    transport: (...x) => chain.transport(...x),
    log: (line) => lines.push(line),
    now: () => clock.ms,
  })
  await service.open()
  return { service, lines, clock }
}

export function headOf(service: Service, chain: TestChain): HistoryHead {
  if (service.head === undefined) throw new Error('no head')
  return parseHistoryHead(service.head, chain.id, START)
}

/** What a wallet gets from the service's files, compared with the vault at the head's block. */
export function eventsOf(service: Service, chain: TestChain) {
  const head = headOf(service, chain)
  const read = (name: string) => {
    if (!service.file(name)) throw new Error('404')
    return fromDisk(service.disk)(name, head.full[0])
  }
  return all(readHistory(chain.id, head, read, chain.vaultAt(head.block.hash)))
}

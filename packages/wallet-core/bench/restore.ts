// SPDX-License-Identifier: GPL-3.0-or-later
// Restore time, old path against new. Not run in CI.
//   pnpm --filter @galeon/wallet-core bench:restore -- [--old <old src/index.ts>] [sizes...]
// The old path is the wallet core before the rework, for example from a git worktree.
import os from 'node:os'
import { Worker } from 'node:worker_threads'
import {
  type OpenWorker,
  type RestoreRequest,
  type RestoredWallet,
  MemoryEventSource,
  Trees,
  loadSodiumX25519,
  localOpener,
  nobleX25519,
  restore,
  snapshot,
  vaultStateOf,
  workerOpener,
} from '../src/index.js'
import { generateHistory } from '../test/generate.js'

type Restore = (req: RestoreRequest) => Promise<readonly RestoredWallet[]>

function nodeWorker(): OpenWorker {
  const w = new Worker(new URL('./open-worker-node.ts', import.meta.url), {
    execArgv: ['--import', 'tsx'],
  })
  const adapter: OpenWorker = {
    onmessage: null,
    postMessage: (m, transfer) => w.postMessage(m, transfer as ArrayBuffer[]),
    terminate: () => void w.terminate(),
  }
  w.on('message', (data) => adapter.onmessage?.({ data }))
  return adapter
}

const outcome = (ws: readonly RestoredWallet[]) =>
  ws.map((w) => [w.summary.noteDigest, w.summary.balance, w.notes.length, w.setAside.length])

async function timed(name: string, fn: () => Promise<readonly RestoredWallet[]>) {
  const t = performance.now()
  const result = await fn()
  const seconds = (performance.now() - t) / 1000
  console.log(`  ${name.padEnd(34)} ${seconds.toFixed(1).padStart(7)} s`)
  return {
    seconds,
    result: JSON.stringify(outcome(result), (_, v) => (typeof v === 'bigint' ? `${v}` : v)),
  }
}

async function run(payments: number, old: Restore | null, workers: number) {
  const t = performance.now()
  const h = await generateHistory(payments)
  console.log(
    `\n${payments} payments, ${h.log.length} events (generated in ${((performance.now() - t) / 1000).toFixed(0)} s)`
  )
  const base: RestoreRequest = {
    phrase: h.phrase,
    config: h.config,
    primary: new MemoryEventSource(h.log),
    secondary: new MemoryEventSource(structuredClone(h.log)),
    from: 1,
    to: h.log.length,
    checkpoint: snapshot(h.log),
    finalState: vaultStateOf(Trees.of(h.log), h.log),
    accounts: h.accounts,
  }
  const sodium = await loadSodiumX25519()
  const fullCheck = { mode: 'full' as const }
  const finalCheck = { mode: 'final-state' as const }
  const pool = workerOpener({ spawn: nodeWorker, size: workers, backend: 'sodium' })
  const runs = [
    old && (await timed('old path', () => old(base))),
    await timed('new, full check, pure JS', () =>
      restore({ ...base, opener: localOpener(nobleX25519), verify: fullCheck })
    ),
    await timed('new, full check, WebAssembly', () =>
      restore({ ...base, opener: localOpener(sodium), verify: fullCheck })
    ),
    await timed('new, final state, WebAssembly', () =>
      restore({ ...base, opener: localOpener(sodium), verify: finalCheck })
    ),
    await timed(`new, final state, ${workers} workers`, () =>
      restore({ ...base, opener: pool, verify: finalCheck })
    ),
  ].filter((x) => x !== null)
  pool.close()
  const same = runs.every((r) => r.result === runs[0].result)
  console.log(`  same notes, balance and digest on every path: ${same ? 'yes' : 'NO'}`)
  if (!same) process.exitCode = 1
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--')
  const at = args.indexOf('--old')
  const oldPath = at >= 0 ? args.splice(at, 2)[1] : null
  const old = oldPath ? ((await import(oldPath)) as { restore: Restore }).restore : null
  const sizes = args.length ? args.map(Number) : [1_000, 10_000, 50_000]
  const workers = Math.max(1, Math.min(4, os.availableParallelism() - 1))
  console.log(
    `${os.cpus()[0]?.model} x${os.availableParallelism()}, ${os.platform()} ${os.arch()}, node ${process.version}`
  )
  if (!old) console.log('no --old given: comparing new paths only')
  for (const n of sizes) await run(n, old, workers)
}

await main()

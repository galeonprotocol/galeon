// SPDX-License-Identifier: GPL-3.0-or-later
// Time of the check and the scan that an open app repeats: from nothing, when nothing is new and
// with one payment more. Not run in CI.
//   pnpm --filter @galeon/wallet-core bench:check [payments]
import os from 'node:os'
import {
  type WalletEvent,
  Trees,
  deriveKeys,
  scan,
  summarize,
  vaultStateOf,
  verifyHistory,
} from '../src/index.js'
import { generateHistory } from '../test/generate.js'

function freeze(x: unknown): void {
  if (typeof x !== 'object' || x === null) return
  Object.values(x).forEach(freeze)
  Object.freeze(x)
}

const payments = Number(process.argv[2] ?? 300)
const { log, phrase, config } = await generateHistory(payments)
const keys = await deriveKeys(phrase, config)
const last = log.map((e) => e.kind).lastIndexOf('deposit')
const stateOf = (events: readonly WalletEvent[]) => vaultStateOf(Trees.of(events), events)
const [short, long] = [log.slice(0, last), log]
const states = [stateOf(structuredClone(short)), stateOf(structuredClone(long))]
log.forEach(freeze)

async function time(name: string, events: readonly WalletEvent[], finalState = states[1]) {
  const start = performance.now()
  // The vault checks what it reads, and the wallet checks what it is given.
  for (let i = 0; i < 2; i++) await verifyHistory(config, events, { finalState })
  const checked = performance.now()
  const { found } = await scan(keys, events)
  summarize(keys, events, found)
  const end = performance.now()
  const ms = (x: number) => `${x.toFixed(0).padStart(6)} ms`
  console.log(`  ${name.padEnd(18)} check ${ms(checked - start)}, scan ${ms(end - checked)}`)
}

console.log(`${payments} payments, ${log.length} events, ${os.cpus()[0].model}`)
await time('from nothing', structuredClone(long))
await time('first', short, states[0])
await time('nothing new', short, states[0])
await time('something new', long)
await time('nothing new', long)

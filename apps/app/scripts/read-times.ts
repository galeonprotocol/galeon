// SPDX-License-Identifier: GPL-3.0-or-later
// How long the app takes to read its vault from the real node, and in how many requests. It only
// reads. An older vault is the same one read from earlier blocks, which have none of its events. "Before"
// is this code with the old settings.
// The node refuses whoever asks too much, so wait a few minutes between two runs.
//   pnpm --filter @galeon/app read-times [days...]
import { ChainVault } from '../src/chain/chain-vault.js'
import { deployed, deployment } from '../src/chain/deployment.js'
import { Pace } from '../src/chain/pace.js'
import { Rpc, type Transport, httpTransport } from '../src/chain/rpc.js'
import type { LogCopy, StoredLogs } from '../src/chain/stored-logs.js'

const BLOCKS_A_DAY = 432_000
/** How the app read until January 2027. */
const BEFORE = { logRange: 10_000, together: 1 }

const { network, binding } = deployed(deployment)
const asked: string[] = []
const node = httpTransport(network.rpcUrl)
const counted: Transport = (method, ...rest) => {
  asked.push(method)
  return node(method, ...rest)
}

/** Stands for the browser's storage, which a script doesn't have. */
function memory(): StoredLogs {
  let copy: LogCopy | undefined
  return {
    load: async () => copy,
    add: async ({ to, hash, logs }, replace) => {
      copy = { logs: [...(replace ? [] : (copy?.logs ?? [])), ...logs], read: to, hash }
      return true
    },
  }
}

function open(startBlock: number, stored?: StoredLogs, { logRange, together } = BEFORE) {
  const pace = new Pace(500)
  const rpc = new Rpc(counted, logRange, pace)
  const until = rpc.until.bind(rpc)
  // Each read has a pace of its own, which starts with this many pages at once.
  rpc.until = (signal) => {
    const own = until(signal)
    own.pace.together = together
    return own
  }
  const sender = { send: () => Promise.reject(new Error('this only reads')) }
  const approvals = async () => []
  const settings = { ...network, startBlock }
  return new ChainVault({ network: settings, rpc, binding, sender, approvals, stored })
}

async function time(name: string, vault: ChainVault): Promise<void> {
  asked.length = 0
  const start = performance.now()
  const result = await vault.history().then(
    ({ log }) => `${log.length} events`,
    (err: Error) => `failed: ${err.message}`
  )
  const seconds = ((performance.now() - start) / 1000).toFixed(1)
  const pages = asked.filter((method) => method === 'eth_getLogs').length
  const counts = `${String(asked.length).padStart(5)} requests, ${String(pages).padStart(4)} for logs`
  console.log(`  ${name.padEnd(28)} ${seconds.padStart(6)} s ${counts}, ${result}`)
}

const now = { logRange: network.logRange, together: new Pace(0).together }
const given = process.argv.slice(2).map(Number)
for (const days of given.length ? given : [5, 30]) {
  const { number } = await new Rpc(node, 1).block('latest')
  const start = Math.min(network.startBlock, number - days * BLOCKS_A_DAY)
  console.log(`\na vault ${((number - start) / BLOCKS_A_DAY).toFixed(0)} days old`)
  const stored = memory()
  const first = open(start, stored, now)
  await time('now, nothing on the device', first)
  await time('now, the same page again', first)
  await time('now, coming back', open(start, stored, now))
  // Last, because so many requests can make the node slow down.
  await time('before, every visit', open(start))
}

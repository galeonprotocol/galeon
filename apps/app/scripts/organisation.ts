// SPDX-License-Identifier: GPL-3.0-or-later
// Pays people from the organisation's side of a test network.
//   pnpm --filter @galeon/app organisation last
//   pnpm --filter @galeon/app organisation pay <address> <amount>
//   pnpm --filter @galeon/app organisation approve <transaction>
// It reads network.json and takes its test keys from the environment. See the README.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatAddress, parseAddress, parseAmount } from '../src/app/format.js'
import { vaultBinding } from '../src/chain/abi.js'
import { parseNetwork } from '../src/chain/network.js'
import { httpTransport } from '../src/chain/rpc.js'
import { ConnectionError } from '../src/vault/vault.js'
import { commands } from './lib/commands.js'
import { nodeProver } from './lib/prover.js'

const usage = 'use: last, pay <address> <amount> or approve <transaction>'
const root = join(import.meta.dirname, '..')
const approvalsFile = join(root, 'approvals.json')

function secret(name: string): string {
  const value = process.env[name] ?? ''
  if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error(`${name} needs 32 bytes in hex, with 0x`)
  return value
}

async function main([command, first, second]: string[]): Promise<void> {
  const binding = vaultBinding
  if (!binding) throw new Error('the contract has no exported ABI yet (src/chain/abi.ts)')
  const network = parseNetwork(JSON.parse(readFileSync(join(root, 'network.json'), 'utf8')))
  const transport = httpTransport(network.rpcUrl)
  const run = await commands({
    network,
    transport,
    binding,
    prover: nodeProver,
    approvalsFile,
    payerKey: secret('GALEON_PAYER_KEY'),
    publisherKey: secret('GALEON_PUBLISHER_KEY'),
    approvalSeed: secret('GALEON_APPROVAL_SEED'),
  })
  if (command === 'last') {
    console.log(formatAddress(await run.lastOwner()))
    console.log("Anyone can register. Compare it with the person's phone before paying.")
  } else if (command === 'pay') {
    const owner = parseAddress(first ?? '')
    const value = parseAmount(second ?? '')
    if (!owner || !value) throw new Error(usage)
    console.log('0x' + (await run.pay(owner, value)))
  } else if (command === 'approve' && first) {
    console.log((await run.approve(first)) ? 'approved' : 'not approved: unknown payer')
  } else throw new Error(usage)
  process.exit(0) // snarkjs keeps its threads open
}

main(process.argv.slice(2)).catch((err: unknown) => {
  if (err instanceof ConnectionError && err.unanswered) {
    const tx = err.tx ? `Transaction 0x${err.tx} may` : 'It may'
    console.error(
      `${tx} have gone through. Look it up before trying again, or you could pay twice.`
    )
  } else console.error(err instanceof Error ? err.message : 'failed')
  process.exit(1)
})

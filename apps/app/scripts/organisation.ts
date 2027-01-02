// SPDX-License-Identifier: GPL-3.0-or-later
// Pays people from the organisation's side of a test network.
//   pnpm --filter @galeon/app organisation key
//   pnpm --filter @galeon/app organisation check
//   pnpm --filter @galeon/app organisation last
//   pnpm --filter @galeon/app organisation pay <code> <amount>
//   pnpm --filter @galeon/app organisation approve <transaction>
// It uses src/chain/deployment.ts and takes its test keys from the environment. `check` needs none,
// and `key` needs only the approval seed.
// See the README.
import { join } from 'node:path'
import { encodeCode } from '@galeon/wallet-core'
import { parseAmount } from '../src/app/format.js'
import { deployed, deployment } from '../src/chain/deployment.js'
import { httpTransport } from '../src/chain/rpc.js'
import { ConnectionError } from '../src/vault/vault.js'
import { approvalKeys, checkNetwork, commands, payee } from './lib/commands.js'
import { nodeProver } from './lib/prover.js'

const usage = 'use: key, check, last, pay <code> <amount> or approve <transaction>'
const root = join(import.meta.dirname, '..')
const approvalsFile = join(root, 'approvals.json')

function secret(name: string): string {
  const value = process.env[name] ?? ''
  if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error(`${name} needs 32 bytes in hex, with 0x`)
  return value
}

async function main([command, first, second]: string[]): Promise<void> {
  if (command === 'key') {
    // Before there is a vault, because it is deployed with this key.
    console.log('0x' + (await approvalKeys(secret('GALEON_APPROVAL_SEED'))).pub)
    return
  }
  const { network, binding } = deployed(deployment)
  const transport = httpTransport(network.rpcUrl)
  if (command === 'check') {
    console.log(await checkNetwork({ network, transport, binding }))
    return
  }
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
    console.log(encodeCode(await run.lastOwner(), network.identity.chain))
    console.log(
      'Anyone can register. Compare all of it with the code the person sees before paying.'
    )
  } else if (command === 'pay') {
    const value = parseAmount(second ?? '')
    if (!first || !value) throw new Error(usage)
    const { chain } = network.identity
    const owner = payee(first, chain)
    // An address in one case hides a mistyped digit, and its code shows it.
    if (/^0x/i.test(first.trim())) console.error(`Paying ${encodeCode(owner, chain)}`)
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

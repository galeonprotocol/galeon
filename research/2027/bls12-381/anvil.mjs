// SPDX-License-Identifier: GPL-3.0-or-later
// A local Anvil chain with the verifiers that snarkjs generates.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { groth16, plonk } from 'snarkjs'
import solc from 'solc'
import { here, run, work } from './common.mjs'

const port = 38655
const snark = here + 'node_modules/.bin/snarkjs'
const word = (x) => BigInt(x).toString(16).padStart(64, '0')

async function rpc(method, ...params) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  const headers = { 'content-type': 'application/json' }
  const reply = await fetch(`http://127.0.0.1:${port}`, { method: 'POST', headers, body })
  const { result, error } = await reply.json()
  if (error) throw new Error(error.message)
  return result
}
async function send(tx) {
  const hash = await rpc('eth_sendTransaction', { gas: '0xa00000', ...tx })
  for (let i = 0; i < 100; i++) {
    const receipt = await rpc('eth_getTransactionReceipt', hash)
    if (receipt) {
      assert.equal(receipt.status, '0x1')
      return receipt
    }
    await sleep(50)
  }
  throw new Error('no receipt')
}
function compile(stem) {
  const file = `${work}${stem}.sol`
  run(snark, ['zkey', 'export', 'solidityverifier', `${work}${stem}.zkey`, file])
  const settings = {
    evmVersion: 'prague',
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['evm.bytecode.object', 'evm.methodIdentifiers'] } },
  }
  const sources = { 'verifier.sol': { content: readFileSync(file, 'utf8') } }
  const output = JSON.parse(
    solc.compile(JSON.stringify({ language: 'Solidity', sources, settings }))
  )
  if (!output.contracts) throw new Error(output.errors.map((e) => e.formattedMessage).join('\n'))
  return Object.values(output.contracts['verifier.sol'])[0].evm
}

/** Proof and public signals as the generated verifier's calldata words, in order. */
export async function callWords(system, proof, publicSignals) {
  const text = await { groth16, plonk }[system].exportSolidityCallData(proof, publicSignals)
  return text.match(/0x[0-9a-f]+/gi).map(BigInt)
}
/** Deploys the verifier of `stem`, for example `deposit.groth16`. */
export async function deploy(stem) {
  const [from] = await rpc('eth_accounts')
  const evm = compile(stem)
  const { contractAddress: to } = await send({ from, data: '0x' + evm.bytecode.object })
  const selector = Object.entries(evm.methodIdentifiers).find(([k]) => k.startsWith('verifyProof('))
  const encode = (list) => '0x' + selector[1] + list.map(word).join('')
  return {
    async accepts(words) {
      const result = await rpc('eth_call', { from, to, data: encode(words) }, 'latest')
      return BigInt(result) === 1n
    },
    async gas(words) {
      return Number((await send({ from, to, data: encode(words) })).gasUsed)
    },
  }
}
/** Runs `fn` with a fresh local chain and stops the chain afterwards. */
export async function withChain(fn) {
  const args = ['--port', String(port), '--hardfork', 'prague', '--silent']
  if (await rpc('eth_chainId').catch(() => null)) throw new Error(`port ${port} is in use`)
  const anvil = spawn('anvil', args, { stdio: 'ignore' })
  try {
    for (let i = 0; i < 100 && !(await rpc('eth_chainId').catch(() => null)); i++) await sleep(100)
    return await fn()
  } finally {
    anvil.kill()
  }
}

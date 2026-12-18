// SPDX-License-Identifier: GPL-3.0-or-later
// Runs the verifiers that snarkjs generates on a local Anvil chain.
// The gas covers a bare verifier call. It leaves out the vault, hashing and transfers.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import solc from 'solc'
import { here, json, modulus, run, shapes, systems, work } from './common.mjs'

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
async function measure(stem, from) {
  const evm = compile(stem)
  const { contractAddress: to } = await send({ from, data: '0x' + evm.bytecode.object })
  const selector = Object.entries(evm.methodIdentifiers).find(([k]) => k.startsWith('verifyProof('))
  const files = [`${work}${stem}.public.json`, `${work}${stem}.proof.json`]
  const text = String(run(snark, ['zkey', 'export', 'soliditycalldata', ...files]))
  // Every argument is a fixed-size array, so the calldata is the words in order.
  const words = text.match(/0x[0-9a-f]+/gi).map(BigInt)
  const encode = (list) => '0x' + selector[1] + list.map(word).join('')
  const valid = async (list) => {
    const result = await rpc('eth_call', { from, to, data: encode(list) }, 'latest')
    return BigInt(result) === 1n
  }
  const first = words.length - json(stem + '.public.json').length
  assert(await valid(words))
  assert(!(await valid(words.with(-1, words.at(-1) + 1n))), 'altered signal')
  assert(!(await valid(words.with(first, modulus))), 'signal outside the field')
  assert(!(await valid(words.with(1, words[1] ^ 1n))), 'altered proof')
  const receipt = await send({ from, to, data: encode(words) })
  return { verifier: stem, gas: Number(receipt.gasUsed) }
}

const args = ['--port', String(port), '--hardfork', 'prague', '--silent']
if (await rpc('eth_chainId').catch(() => null)) throw new Error(`port ${port} is in use`)
const anvil = spawn('anvil', args, { stdio: 'ignore' })
try {
  for (let i = 0; i < 100 && !(await rpc('eth_chainId').catch(() => null)); i++) await sleep(100)
  const [from] = await rpc('eth_accounts')
  const rows = []
  for (const shape of shapes) {
    for (const system of systems) rows.push(await measure(`${shape}.${system}`, from))
  }
  console.table(rows)
} finally {
  anvil.kill()
}

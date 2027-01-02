// SPDX-License-Identifier: GPL-3.0-or-later
// Starts a local chain with the real EntryPoint 0.8, Pimlico's bundler (Alto) and its mock
// paymaster, which signs for Pimlico's real paymaster contract. Prints the addresses once ready.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { paymaster } from '@pimlico/mock-paymaster'
import {
  concat,
  createTestClient,
  getContractAddress,
  http,
  parseEther,
  publicActions,
  walletActions,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  entryPoint06Address,
  entryPoint07Address,
  entryPoint08Address,
} from 'viem/account-abstraction'
import { foundry } from 'viem/chains'

const modules = new URL('./node_modules/', import.meta.url)
const readJson = (path) => JSON.parse(readFileSync(new URL(path, modules), 'utf8'))
const artifact = (name) => readJson(`@account-abstraction/contracts/artifacts/${name}.json`)

const DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C'
// The salts of the public deployments, so both contracts get their public addresses.
const CONTRACTS = [
  ['EntryPoint', '0x0a59dbff790c23c976a548690c27297883cc66b4c67024f9117b0238995e35e9'],
  ['Simple7702Account', `0x${'00'.repeat(32)}`],
]
const EXECUTOR = generatePrivateKey()
const UTILITY = generatePrivateKey()

const children = []
const stop = () => children.forEach((child) => child.kill('SIGKILL'))
process.on('exit', stop)
process.on('SIGTERM', () => process.exit(0))
// The test that started this may die without a signal. Its end of the pipe closes then.
process.stdin.on('end', () => process.exit(0)).resume()

const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

/** Starts a process and waits until it answers JSON-RPC. */
async function start(command, args, url, method) {
  let output = ''
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  children.push(child)
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => (output = (output + chunk).slice(-4000)))
  }
  for (let i = 0; i < 240; i++) {
    if (child.exitCode !== null) break
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] })
    const headers = { 'content-type': 'application/json' }
    const response = await fetch(url, { method: 'POST', headers, body }).catch(() => null)
    if (response?.ok) return
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`${command} did not start\n${output}`)
}

const [chainPort, altoPort, paymasterPort] = [await freePort(), await freePort(), await freePort()]
const rpcUrl = `http://127.0.0.1:${chainPort}`
const altoUrl = `http://127.0.0.1:${altoPort}/v2/rpc`

// Anvil's npm launcher needs an install script, so the binary is run directly.
const anvil = fileURLToPath(
  new URL(
    `.pnpm/node_modules/@foundry-rs/anvil-${process.platform}-${process.arch === 'x64' ? 'amd64' : process.arch}/bin/anvil`,
    modules
  )
)
await start(anvil, ['--port', chainPort, '--block-time', '1', '--silent'], rpcUrl, 'eth_chainId')

const client = createTestClient({
  mode: 'anvil',
  chain: foundry,
  transport: http(rpcUrl),
  account: privateKeyToAccount(EXECUTOR),
  pollingInterval: 100,
})
  .extend(publicActions)
  .extend(walletActions)

for (const key of [EXECUTOR, UTILITY]) {
  await client.setBalance({ address: privateKeyToAccount(key).address, value: parseEther('1000') })
}

for (const [name, salt] of CONTRACTS) {
  const { bytecode } = artifact(name)
  const address = getContractAddress({ opcode: 'CREATE2', from: DEPLOYER, salt, bytecode })
  const hash = await client.sendTransaction({ to: DEPLOYER, data: concat([salt, bytecode]) })
  await client.waitForTransactionReceipt({ hash })
  if (!(await client.getCode({ address }))) throw new Error(`${name} was not deployed`)
}

// The mock paymaster also funds itself on 0.6 and 0.7 and stops if it can't. Nothing else uses them,
// so a copy of 0.8 at their addresses is enough.
const bytecode = await client.getCode({ address: entryPoint08Address })
for (const address of [entryPoint06Address, entryPoint07Address]) {
  await client.setCode({ address, bytecode })
}

// A published token with ERC-2612 permits. Like a withdrawal, anyone may send a signed permit, its
// signature fixes the amount and the account, and it works once.
const token = readJson('@uniswap/v2-core/build/UniswapV2ERC20.json')
const hash = await client.deployContract({
  abi: token.abi,
  bytecode: `0x${token.evm.bytecode.object}`,
})
const { contractAddress: target } = await client.waitForTransactionReceipt({ hash })

await start(
  process.execPath,
  [
    fileURLToPath(new URL('@pimlico/alto/esm/cli/alto.js', modules)),
    ...['--entrypoints', entryPoint08Address],
    ...['--rpc-url', rpcUrl, '--port', altoPort],
    ...['--executor-private-keys', EXECUTOR, '--utility-private-key', UTILITY],
    // Anvil lacks the tracer that safe mode needs.
    ...['--safe-mode', 'false', '--log-level', 'error'],
  ],
  altoUrl,
  'eth_supportedEntryPoints'
)
const server = paymaster({
  anvilRpc: rpcUrl,
  altoRpc: altoUrl,
  port: paymasterPort,
  host: '127.0.0.1',
})
await server.start()
// It doesn't wait for its deposit to be mined.
const ready = (await client.getBlockNumber()) + 2n
while ((await client.getBlockNumber({ cacheTime: 0 })) < ready) {
  await new Promise((resolve) => setTimeout(resolve, 100))
}

// Pimlico's service takes a delegated key's `factory` only as 0x7702, and its mock paymaster signs
// only for the one padded to 20 bytes. This stands in front and answers like the service. The bundler
// gets the padded one too, because that is what the mock signed. The chain hashes both the same.
const PADDED = '0x7702000000000000000000000000000000000000'
const frontPort = await freePort()
createHttpServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const call = JSON.parse(Buffer.concat(chunks).toString())
  response.setHeader('content-type', 'application/json')
  const op = call.params?.[0]
  if (op?.factory === PADDED) {
    const message = 'Invalid EIP-7702 authorization: factory is neither null or 0x7702.'
    response.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, error: { code: -32602, message } }))
    return
  }
  if (op?.factory === '0x7702') op.factory = PADDED
  const headers = { 'content-type': 'application/json' }
  const reply = await fetch(`http://127.0.0.1:${paymasterPort}`, {
    ...{ method: 'POST', headers },
    body: JSON.stringify(call),
  })
  response.statusCode = reply.status
  response.end(await reply.text())
}).listen(frontPort, '127.0.0.1')

console.log(
  JSON.stringify({
    rpcUrl,
    bundlerUrl: `http://127.0.0.1:${frontPort}`,
    target,
    abi: token.abi,
  })
)

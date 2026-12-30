// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-066
//
// Base Sepolia, or a copy of it on this machine: the connection, and what must be true on the chain before
// anything is sent. The address of the node can hold a key, so no message ever has it.
import { ask, createdAddress, hex, isLocal, requireLocalAnvil, rpc, same, word } from './chain.mjs'
import { BASE_SEPOLIA } from './settings.mjs'

export const RPC_VARIABLE = 'BASE_SEPOLIA_RPC_URL'

const GWEI = 10n ** 9n
/** Above this price per gas something is wrong. Base Sepolia normally asks for about 0.005 gwei. */
const HIGHEST_PRICE = 5n * GWEI
/** More transactions than this don't belong to an account that only deploys. */
const MOST_TRANSACTIONS = 100
/** Base's own contract that knows what the data of a transaction costs. */
export const FEE_ORACLE = '0x420000000000000000000000000000000000000F'
const L1_FEE_UPPER_BOUND = '0xf1c7a58b' // getL1FeeUpperBound(uint256)

export const wait = (time) => new Promise((done) => setTimeout(done, time))

/** What a node says when it is busy, or behind another one at the same address. */
const PASSING =
  /block not found|header not found|unknown block|out ?of ?range|rate limit|too many|time[d ]*out|busy|temporar/i

/** Every part of an address that could be a key: in the host, the path or the query. The longest come first. */
function secretsOf(url) {
  const { hostname, pathname, search, searchParams } = new URL(url)
  const written = search.slice(1).split('&')
  const parts = [
    ...[hostname.split('.'), pathname.split('/')].flat(),
    ...[...searchParams.values(), ...written.map((one) => one.slice(one.indexOf('=') + 1))],
  ]
  return [url, hostname, search, ...parts.filter((part) => part.length > 5)]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
}

/**
 * A connection that asks again when the node is slow, busy or behind. An answer that is wrong stays wrong.
 * Sending the same signed transaction twice is harmless, so that is repeated too.
 */
export function connect(url, { tries = 9, pause = 500, timeout = 30_000 } = {}) {
  // In any case, because a URL has the host in small letters and the node may repeat it as it was typed.
  const secrets = new RegExp(secretsOf(url).map(RegExp.escape).join('|'), 'gi')
  const clean = (text) => text.replace(secrets, '<node>')
  async function request(method, params) {
    for (let i = 1; ; i++) {
      let problem = 'the node did not answer'
      try {
        const result = await ask(url, method, params, AbortSignal.timeout(timeout))
        if (result !== undefined) return result
      } catch (error) {
        if (error.fromNode) problem = clean(error.message)
        if (error.fromNode && !PASSING.test(problem)) {
          throw Object.assign(new Error(problem), { fromNode: true })
        }
      }
      if (i === tries) throw new Error(`${method} failed ${tries} times: ${problem}`)
      await wait(Math.min(pause * 2 ** (i - 1), 8 * pause))
    }
  }
  return { request }
}

/**
 * Opens Base Sepolia over https, or with `copy` an anvil on 127.0.0.1. There is nothing in between, and only
 * the address and the name of the record depend on it. Every later check is the same for both.
 */
export async function openBaseSepolia(url, copy, options) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    const example = copy ? 'http://127.0.0.1:8545' : 'https://sepolia.base.org'
    throw new Error(`Set ${RPC_VARIABLE} to the address of a node, for example ${example}`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Refused: ${RPC_VARIABLE} has a user or password. Use an address without them`)
  }
  if (copy && !isLocal(url)) {
    throw new Error('Refused: --copy is only for anvil on http://127.0.0.1')
  }
  if (!copy && parsed.protocol !== 'https:') {
    throw new Error(
      `Refused: ${RPC_VARIABLE} must start with https://. For a local copy, add --copy`
    )
  }
  if (copy) await requireLocalAnvil(url)
  const node = connect(url, options)
  // A copy has the same chain number, and can also be behind https. A node can lie about its name, so the guide
  // repeats the check through a second provider.
  if (!copy && /^anvil\//i.test(await rpc(node, 'web3_clientVersion'))) {
    throw new Error('Refused: this node is anvil, so it has a copy and not Base Sepolia itself')
  }
  const chainId = Number(await rpc(node, 'eth_chainId'))
  if (chainId !== BASE_SEPOLIA.chainId) {
    throw new Error(`Refused: the node is on chain ${chainId}, and Base Sepolia is 84532`)
  }
  return node
}

/**
 * The deployer signs, so its key exists. Of an admin that is another account nobody would notice a wrong address,
 * so it must be a contract. An account with borrowed code (EIP-7702) isn't one, and that code could act in the
 * name of the deployer.
 */
export async function requireAccounts(node, settings) {
  const { deployer } = settings
  if ((await rpc(node, 'eth_getCode', deployer, 'latest')) !== '0x') {
    throw new Error('Refused: the deployer has code, which could act in its name. Remove it first')
  }
  for (const name of ['settingsAdmin', 'upgradeAdmin']) {
    if (same(settings[name], deployer)) continue
    const code = await rpc(node, 'eth_getCode', settings[name], 'latest')
    if (code === '0x' || /^0xef0100/i.test(code)) {
      throw new Error(
        `Refused: ${name} has no contract on this chain. It should be the deployer or a Safe`
      )
    }
  }
}

export const nextNonce = async (node, account, tag = 'latest') =>
  Number(await rpc(node, 'eth_getTransactionCount', account, tag))

export async function requireNothingPending(node, account) {
  const latest = await nextNonce(node, account)
  if ((await nextNonce(node, account, 'pending')) > latest) {
    throw new Error('Refused: the deployer has a pending transaction. Wait until it is done')
  }
  return latest
}

/**
 * Looks at every contract that this deployer has created, so a lost record doesn't lead to a second vault.
 * It can't see a vault that another deployer made. `nonce` comes from the block `tag`, and the code is read there
 * too, so a machine that is behind can't answer that there is no vault.
 */
export async function requireNoOtherVault(node, settings, contracts, nonce, tag) {
  if (nonce > MOST_TRANSACTIONS) {
    throw new Error(`Refused: the deployer has sent ${nonce} transactions. Use a new account`)
  }
  const data = '0x' + contracts.vaultCode.selectors['version()']
  for (let i = 0; i < nonce; i++) {
    const address = createdAddress(settings.deployer, i)
    const code = await rpc(node, 'eth_getCode', address, tag)
    if (!same(code, contracts.vault.runtimeCode)) continue
    const version = await rpc(node, 'eth_call', { to: address, data }, tag)
    if (same(version, '0x' + word(settings.version))) {
      throw new Error(`Refused: this deployer already made a vault of this version: ${address}`)
    }
  }
}

/** The highest price per gas that a transaction may pay, for all of them. */
async function readPrice(node) {
  const { baseFeePerGas } = await rpc(node, 'eth_getBlockByNumber', 'latest', false)
  const tip = BigInt(await rpc(node, 'eth_maxPriorityFeePerGas'))
  const highest = 3n * BigInt(baseFeePerGas) + tip
  if (highest > HIGHEST_PRICE) {
    throw new Error('Refused: gas costs far more than usual on this network. Try again later')
  }
  return { highest, tip }
}

/** The price for these steps, the most that they can cost with a fifth more, and what the account has. */
export async function readMoney(node, account, steps) {
  const price = await readPrice(node)
  let cost = 0n
  for (const { gas, data } of steps) {
    // Its own data, and a little more for the signature and the other fields.
    const read = L1_FEE_UPPER_BOUND + word(data.length / 2 + 200)
    const l1Fee = await rpc(node, 'eth_call', { to: FEE_ORACLE, data: read }, 'latest')
    if (l1Fee === '0x') throw new Error('Refused: the node has no contract for the fees of Base')
    cost += BigInt(gas) * price.highest + 2n * BigInt(l1Fee)
  }
  const balance = BigInt(await rpc(node, 'eth_getBalance', account, 'latest'))
  return { price, most: (cost * 6n) / 5n, balance }
}

/** The receipt, once its block is the one that the node gives for that number. Null while it isn't. */
export async function settledReceipt(node, hash) {
  const receipt = await rpc(node, 'eth_getTransactionReceipt', hash)
  if (!receipt?.blockNumber) return null
  const block = await rpc(node, 'eth_getBlockByNumber', hex(Number(receipt.blockNumber)), false)
  return block && same(block.hash, receipt.blockHash) ? receipt : null
}

/**
 * Whether the network can still undo the block of the deployment, and the latest block, for the checks. A node
 * whose latest block is older than its final one could miss a change, so it is refused, and so is one that gives no
 * final block.
 */
export async function finality(node, { deploymentBlock, deploymentBlockHash }) {
  const block = await rpc(node, 'eth_getBlockByNumber', hex(deploymentBlock), false)
  if (!same(block?.hash, deploymentBlockHash)) {
    throw new Error('The block of the deployment was replaced. This record no longer counts')
  }
  const last = await rpc(node, 'eth_getBlockByNumber', 'finalized', false)
  if (!last?.number) {
    throw new Error(
      'Refused: the node gives no final block, so it could be behind. Try again in a minute, or use another node'
    )
  }
  const final = Number(last.number)
  const latest = Number(await rpc(node, 'eth_blockNumber'))
  if (latest < final) {
    throw new Error(
      `The node is behind: its latest block is ${latest}, and block ${final} is final already. Try again in a minute, or use another node`
    )
  }
  return { isFinal: final >= deploymentBlock, missing: deploymentBlock - final, latest }
}

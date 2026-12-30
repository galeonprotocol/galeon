// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-041
//
// Talks to a node, and decides whether it may receive transactions. Needs Node and Foundry's `cast`.
import { execFileSync } from 'node:child_process'

export const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()

/** Asks once. An error that the node itself answers has `fromNode`. */
export async function ask(url, method, params, signal) {
  const answer = await fetch(url, {
    method: 'POST',
    // A redirect could lead to another machine.
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal,
  })
  const { result, error } = await answer.json()
  if (error) throw Object.assign(new Error(`${method}: ${error.message}`), { fromNode: true })
  return result
}

/** `node` is an address, or the patient connection that `network.mjs` opens. */
export const rpc = (node, method, ...params) =>
  typeof node === 'string' ? ask(node, method, params) : node.request(method, params)

export const hex = (value) => '0x' + value.toString(16)

/** Only this exact address counts as local. A name such as `localhost` can point elsewhere. */
export function isLocal(url) {
  const { protocol, hostname } = new URL(url)
  return protocol === 'http:' && hostname === '127.0.0.1'
}

/**
 * Throws unless transactions may go there: 127.0.0.1, and anvil answers. The second check stops a
 * tunnel or a real node that listens on this machine.
 */
export async function requireLocalAnvil(url) {
  if (!isLocal(url)) {
    throw new Error('Refused: this version only sends to anvil on http://127.0.0.1')
  }
  const version = await rpc(url, 'web3_clientVersion')
  if (!/^anvil\//.test(version)) throw new Error(`Refused: ${version} is not anvil`)
  return rpc(url, 'anvil_nodeInfo')
}

const cast = (...args) => execFileSync('cast', args, { encoding: 'utf8' }).trim()

export const keccak = (data) => cast('keccak', data)

/** The address with the upper and lower case letters of EIP-55. */
export const checksummed = (address) => cast('to-check-sum-address', address)

/** The address of the contract that an account creates with this nonce. */
export const createdAddress = (account, nonce) =>
  cast('compute-address', account, '--nonce', String(nonce)).match(/0x[0-9a-fA-F]{40}/)[0]

/** One 32-byte word without 0x, from a number or from hex padded on the left. */
export function word(value) {
  const digits = typeof value === 'string' ? value.slice(2) : BigInt(value).toString(16)
  if (digits.length > 64) throw new Error('Longer than a word: ' + value)
  return digits.toLowerCase().padStart(64, '0')
}

export function decodeString(data) {
  const bytes = Buffer.from(data.slice(2), 'hex')
  const start = Number(BigInt('0x' + bytes.subarray(0, 32).toString('hex')))
  const length = Number(BigInt('0x' + bytes.subarray(start, start + 32).toString('hex')))
  return bytes.subarray(start + 32, start + 32 + length).toString('utf8')
}

/** Sends from an account that anvil itself holds, so no key is needed here. */
export async function send(url, transaction) {
  await requireLocalAnvil(url)
  const hash = await rpc(url, 'eth_sendTransaction', transaction)
  for (let i = 0; i < 100; i++) {
    const receipt = await rpc(url, 'eth_getTransactionReceipt', hash)
    if (receipt) {
      if (receipt.status !== '0x1') throw new Error('The transaction failed: ' + hash)
      return receipt
    }
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error('No receipt after 10 seconds: ' + hash)
}

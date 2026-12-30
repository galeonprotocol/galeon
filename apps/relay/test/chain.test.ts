// SPDX-License-Identifier: GPL-3.0-or-later
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { encodeErrorResult, parseAbi } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { foundry } from 'viem/chains'
import { afterEach, expect, it } from 'vitest'
import { connect, simulate } from '../src/chain'
import { createFundedSender } from '../src/funded-sender'
import { RECIPIENT, TARGET } from './helpers'

let close = () => {}
afterEach(() => close())

/** A node that answers every call with this error, and that also notes other requests. */
async function node(error: object) {
  const paths: string[] = []
  const server = createServer((request, response) => {
    paths.push(request.url!)
    request.resume()
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  close = () => {
    server.closeAllConnections()
    server.close()
  }
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, paths }
}

const run = (url: string) =>
  simulate(connect(foundry, url), { from: RECIPIENT, to: TARGET, data: '0x12', gas: 1n })

it('does not fetch the URLs that a contract reverts with', async () => {
  const error = { code: 3, message: 'execution reverted', data: '0x' }
  const { url, paths } = await node(error)
  error.data = encodeErrorResult({
    abi: parseAbi(['error OffchainLookup(address, string[], bytes, bytes4, bytes)']),
    args: [TARGET, [`${url}/internal`], '0x', '0x12345678', '0x'],
  })
  await expect(run(url)).rejects.toMatchObject({ code: 'would_revert' })
  expect(paths).toEqual(['/'])
})

it('tells a revert from a node that refuses to answer', async () => {
  const { url } = await node({ code: -32005, message: 'rate limit' })
  await expect(run(url)).rejects.toMatchObject({ code: 'unavailable', source: 'chain' })
  close()
  const empty = await node({ code: -32000, message: 'out of gas' })
  await expect(run(empty.url)).rejects.toMatchObject({ code: 'would_revert' })
})

it('says that the chain is unavailable when a funded account cannot reach it', async () => {
  const owner = privateKeyToAccount(generatePrivateKey())
  const sender = createFundedSender(connect(foundry, 'http://127.0.0.1:9'), owner, TARGET)
  const unavailable = { code: 'unavailable', source: 'chain' }
  await expect(sender.outcome(`0x${'11'.repeat(32)}`)).rejects.toMatchObject(unavailable)
  await expect(sender.quote('0x', '0x', 0n)).rejects.toMatchObject(unavailable)
})

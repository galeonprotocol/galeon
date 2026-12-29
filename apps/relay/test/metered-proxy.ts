// SPDX-License-Identifier: GPL-3.0-or-later
// Stands in front of a bundler and adds up what Pimlico would charge for each request.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/** Credits for each method: https://docs.pimlico.io/guides/pricing (read in December 2026). */
const CREDITS: Readonly<Record<string, number>> = {
  pimlico_getUserOperationGasPrice: 10,
  pm_getPaymasterStubData: 200,
  eth_estimateUserOperationGas: 200,
  pm_getPaymasterData: 300,
  eth_sendUserOperation: 500,
  eth_getUserOperationReceipt: 10,
  eth_supportedEntryPoints: 1,
}

export interface MeteredProxy {
  readonly url: string
  readonly methods: string[]
  /** Methods whose answers get lost after the bundler has seen the request. */
  readonly lost: Set<string>
  /** What the requests since the last call would have cost. */
  credits(): number
  stop(): void
}

export async function startMeteredProxy(target: string): Promise<MeteredProxy> {
  const methods: string[] = []
  const lost = new Set<string>()
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk as Buffer)
      const body = Buffer.concat(chunks).toString()
      const { method } = JSON.parse(body) as { method: string }
      methods.push(method)
      const headers = { 'content-type': 'application/json' }
      const answer = await fetch(target, { method: 'POST', headers, body })
      if (lost.has(method)) throw new Error('lost')
      response.writeHead(answer.status, headers)
      response.end(await answer.text())
    })().catch(() => response.destroy())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    methods,
    lost,
    credits() {
      return methods.splice(0).reduce((sum, method) => {
        const credits = CREDITS[method]
        if (credits === undefined) throw new Error(`no price for ${method}`)
        return sum + credits
      }, 0)
    },
    stop() {
      server.closeAllConnections()
      server.close()
    },
  }
}

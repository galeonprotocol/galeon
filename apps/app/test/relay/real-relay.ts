// SPDX-License-Identifier: GPL-3.0-or-later
// The relay's own server, over HTTP, on its local chain: the real EntryPoint and Pimlico's bundler
// and paymaster. Nothing of the relay is copied here.
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { resolve } from 'node:path'
import { addr } from 'micro-eth-signer'
import { type Call, Rpc, httpTransport } from '../../src/chain/rpc.js'

/** Set `RELAY_FOLDER` to use the relay of another checkout. */
const folder = resolve(process.env.RELAY_FOLDER ?? `${import.meta.dirname}/../../../relay`)
export const hasRelay = existsSync(`${folder}/package.json`)

type Handler = (request: Request) => Promise<Response>
interface LocalChain {
  readonly rpcUrl: string
  readonly bundlerUrl: string
  readonly target: string
  readonly abi: unknown
  stop(): void
}
interface RelayCode {
  startLocalChain(): Promise<LocalChain>
  readConfig(env: Record<string, string>): object
  createRelayHandler(config: object, log: (line: string) => void): Handler
  createNodeServer(handler: Handler): Server
}

const ORIGIN = 'https://app.example'
const SPENDER = 0xbbn
const ENTRY_POINT = 0x4337084d9e255ff0702461cf8895ce9e3b5ff108n
const word = (x: bigint) => x.toString(16).padStart(64, '0')

/** What the relay may pay for, on the published token of its local chain. */
const FUNCTIONS = ['approve', 'transfer'].map((name) => ({
  ...{ name, once: { nullifier: ['value'] }, callsPerMinute: 1000, ethPerDay: '1' },
}))

export async function startRelays() {
  const load = (path: string) => import(/* @vite-ignore */ `${folder}/${path}`)
  const parts = ['test/local-chain', 'src/config', 'src/create', 'src/node-server']
  const code: RelayCode = Object.assign(
    {},
    ...(await Promise.all(parts.map((p) => load(p + '.ts'))))
  )
  const chain = await code.startLocalChain()
  const transport = httpTransport(chain.rpcUrl)
  const rpc = new Rpc(transport, 10_000)
  const target = BigInt(chain.target)
  const servers: Server[] = []

  /** Its own relay account, so its calls can be counted. `wait` is in seconds. */
  async function open(wait: number) {
    const key = '0x' + randomBytes(32).toString('hex')
    const config = {
      ...code.readConfig({
        ...{ RELAY_CHAIN_ID: '31337', RELAY_RPC_URL: chain.rpcUrl, RELAY_PRIVATE_KEY: key },
        ...{ RELAY_VAULT_ADDRESS: chain.target, RELAY_VAULT_ABI: JSON.stringify(chain.abi) },
        ...{ RELAY_FUNCTIONS: JSON.stringify(FUNCTIONS), RELAY_ORIGINS: ORIGIN },
        ...{ RELAY_SENDER: 'pimlico', PIMLICO_API_KEY: 'local', PIMLICO_POLICY_ID: 'sp_local' },
        ...{ RELAY_STORE: 'memory', RELAY_MAX_GAS: '2000000', RELAY_ETH_PER_DAY: '10' },
        ...{ RELAY_REQUESTS_PER_MINUTE: '1000', RELAY_MAX_DATA_BYTES: '200' },
        RELAY_WAIT_SECONDS: String(wait),
      }),
      // The one setting that can't come from the environment: the local bundler's address.
      sender: { kind: 'pimlico', bundlerUrl: chain.bundlerUrl, policyId: 'sp_local' },
    }
    const server = code.createNodeServer(code.createRelayHandler(config, () => {}))
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const account = BigInt(addr.fromPrivateKey(key))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    /** `fetch` as the app's page would do it, with what it asked and was told. */
    const seen: { path: string; status?: string; error?: string }[] = []
    const asPage =
      (origin = ORIGIN): typeof fetch =>
      async (input, init) => {
        const headers = { ...(init?.headers as Record<string, string>), origin }
        const response = await fetch(input, { ...init, headers })
        const { status, error } = (await response.clone().json()) as Record<string, string>
        seen.push({ path: new URL(String(input)).pathname, status, error })
        return response
      }
    /** Whether each operation of this account worked, in order. */
    const operations = async () => {
      const { number } = await rpc.block('latest')
      const logs = await rpc.logs(ENTRY_POINT, 0, number)
      const own = logs.filter((l) => l.topics.length === 4 && BigInt(l.topics[2]) === account)
      return own.map((l) => BigInt('0x' + l.data.slice(66, 130)) === 1n)
    }
    const setBalance = async (value: bigint) => {
      const slot = await transport('web3_sha3', ['0x' + word(account) + word(1n)])
      await transport('anvil_setStorageAt', [chain.target, slot, '0x' + word(value)])
    }
    return { url, seen, asPage, operations, setBalance }
  }

  const call =
    (selector: string) =>
    (value: bigint): Call => ({
      to: target,
      data: selector + word(SPENDER) + word(value),
    })
  return {
    ...{ open, rpc, transport },
    /** Always works. The relay takes each value once. */
    approve: call('0x095ea7b3'),
    /** Works only with enough balance. */
    transfer: call('0xa9059cbb'),
    stop() {
      for (const server of servers) server.close()
      chain.stop()
    },
  }
}

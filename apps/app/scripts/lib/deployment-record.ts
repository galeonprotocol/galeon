// SPDX-License-Identifier: GPL-3.0-or-later
// Turns the public record of a vault's deployment into the app's settings.
import { formatAddress, parseAddress } from '../../src/app/format.js'
import { type Deployment, deployed } from '../../src/chain/deployment.js'
import { galeonVault } from '../../src/chain/galeon-vault.js'
import { APPROVALS_PATH } from './hosting.js'

/** What this app was made for. A record of anything else is refused. */
const WANTED = { status: 'finished', network: 'base-sepolia', chainId: 84532, release: 1 } as const

/** Where people open the app. The relay is on another host. */
const APP = 'https://app.galeonprotocol.org'
/** Needs no key, and allows any site to ask. */
const RPC_URL = 'https://base-sepolia-rpc.publicnode.com'
/** It answers for this many blocks at once, and for no more, as of 2 January 2027. */
const LOG_RANGE = 50_000

type Fields = Readonly<Record<string, unknown>>
export type NetworkFile = Deployment['network']

const fields = (value: unknown): Fields =>
  value && typeof value === 'object' ? (value as Fields) : {}

/** JSON written from big numbers has them as text. */
const plain = (value: unknown): unknown =>
  typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value

function address(all: Fields, name: string): bigint {
  const value = all[name]
  // Mixed capitals must match their checksum, so a mistyped address doesn't get through.
  const parsed = typeof value === 'string' ? parseAddress(value) : undefined
  if (parsed === undefined) throw new Error(`The record has no valid addresses.${name}.`)
  return parsed
}

/** Only `https` and a host: the relay answers at the root of its address. */
function relayAddress(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (url?.protocol !== 'https:' || ![url.origin, `${url.origin}/`].includes(value)) {
    throw new Error("The relay's address has to be like https://relay.example, with no path.")
  }
  if (url.origin === APP) throw new Error("That is the app's own address, not the relay's.")
  return url.origin
}

/** The settings for the vault of this record. Throws a message that says what is wrong with it. */
export function networkFrom(record: unknown, relay: string): NetworkFile {
  const all = fields(record)
  for (const [name, wanted] of Object.entries(WANTED)) {
    if (plain(all[name]) !== wanted) {
      throw new Error(`The record's ${name} is ${JSON.stringify(all[name])}, not ${wanted}.`)
    }
  }
  const addresses = fields(all.addresses)
  const names = ['vault', 'vaultCode', 'token'] as const
  const [vault, code, token] = names.map((name) => address(addresses, name))
  if (new Set([vault, code, token]).size !== names.length) {
    throw new Error('The record has the same address for two of the vault, its code and the token.')
  }
  const network = {
    chain: WANTED.chainId,
    vault: formatAddress(vault),
    token: formatAddress(token),
    // The vault keeps the owner records itself.
    keystore: formatAddress(vault),
    version: plain(all.version) as number,
    configId: all.configId as string,
    startBlock: plain(all.deploymentBlock) as number,
    readTag: 'latest',
    rpcUrl: RPC_URL,
    logRange: LOG_RANGE,
    approvalsUrl: APPROVALS_PATH,
    senderUrl: relayAddress(relay),
  }
  // Block 0 would pass as a start, and make every first read ask for the whole chain.
  if (network.startBlock === 0) throw new Error('The record has no deploymentBlock.')
  deployed({ network, binding: galeonVault })
  return network
}

const IMPORT = "import { galeonVault } from './galeon-vault.js'\n"
const BEFORE = 'import { NETWORK_FIELDS'
const EXPORT = 'export const deployment: Deployment | undefined ='
const VALUE =
  /^(const vault = '0x\w+'\nconst usdc = '0x\w+'\n)?export const deployment: Deployment \| undefined = (undefined|\{\n[\s\S]*?\n\})$/m

/**
 * The text of deployment.ts with this vault in it, in place of none or of an earlier one. The two
 * addresses have names of their own because the secret scan takes `token: '0x…'` for an access token.
 */
export function withVault(source: string, network: NetworkFile): string {
  if (!VALUE.test(source) || !source.includes(BEFORE)) {
    throw new Error('deployment.ts has another form than this command knows. Fill it in by hand.')
  }
  const { vault, token, keystore, ...rest } = network
  if (keystore !== vault) throw new Error('The keystore has to be the vault.')
  const lines = Object.entries(rest).map(([name, value]) => {
    return `    ${name}: ${typeof value === 'number' ? value : `'${value}'`},\n`
  })
  const value = `{\n  network: {\n    ...{ vault, keystore: vault, token: usdc },\n${lines.join('')}  },\n  binding: galeonVault,\n}`
  const filled = `const vault = '${vault}'\nconst usdc = '${token}'\n${EXPORT} ${value}`
  const imported = source.includes(IMPORT) ? source : source.replace(BEFORE, IMPORT + BEFORE)
  return imported.replace(VALUE, () => filled)
}

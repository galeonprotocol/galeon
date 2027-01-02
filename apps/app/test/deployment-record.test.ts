// SPDX-License-Identifier: GPL-3.0-or-later
// From the public record of a deployment to the app's settings.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { networkFrom, withVault } from '../scripts/lib/deployment-record.js'
import { type Deployment, deployed, deployment } from '../src/chain/deployment.js'
import { galeonVault } from '../src/chain/galeon-vault.js'

const address = (byte: string) => '0x' + byte.repeat(20)
/** The last letter should be small, by the address's checksum. */
const MISTYPED = '0x036CbD53842c5426634e7929541eC2318f3dCF7E'
const RELAY = 'https://relay.example'
const record = {
  ...{ chainId: 84532, status: 'finished', network: 'base-sepolia', release: 1, version: 1 },
  ...{ configId: '0x' + 'c0'.repeat(32), deploymentBlock: 78_000_000 },
  addresses: { vault: address('11'), vaultCode: address('33'), token: address('22') },
}
const other = (change: object) => () => networkFrom({ ...record, ...change }, RELAY)
const at = (change: object) => other({ addresses: { ...record.addresses, ...change } })

describe('the settings from a deployment record', () => {
  it('are the ones the app has, from the public record of the vault it uses', () => {
    const root = join(import.meta.dirname, '..')
    const source = readFileSync(join(root, 'src/chain/deployment.ts'), 'utf8')
    const file = join(root, '../../docs/deployments/base-sepolia-v1.json')
    const network = networkFrom(
      JSON.parse(readFileSync(file, 'utf8')),
      String(deployment!.network.senderUrl)
    )
    expect(withVault(source, network)).toBe(source)
  })

  it('takes the proxy, which also keeps the owner records', () => {
    expect(networkFrom(record, RELAY)).toEqual({
      ...{ chain: 84532, vault: address('11'), token: address('22'), keystore: address('11') },
      ...{ version: 1, configId: record.configId, startBlock: 78_000_000, readTag: 'latest' },
      ...{ rpcUrl: 'https://base-sepolia-rpc.publicnode.com', logRange: 10_000 },
      ...{ approvalsUrl: '/approvals.json', senderUrl: RELAY },
    })
  })

  it('takes numbers that the record has as text', () => {
    const text = { chainId: '84532', release: '1', version: '1', deploymentBlock: '78000000' }
    expect(other(text)()).toEqual(networkFrom(record, RELAY))
  })

  it('refuses a deployment that stopped halfway, another network and another release', () => {
    expect(other({ status: 'started' })).toThrow('status is "started", not finished')
    expect(other({ network: 'base' })).toThrow('network is "base", not base-sepolia')
    expect(other({ chainId: 8453 })).toThrow('chainId is 8453')
    expect(other({ release: 2 })).toThrow('release is 2, not 1')
    expect(() => networkFrom({}, RELAY)).toThrow('status is undefined')
    expect(() => networkFrom(null, RELAY)).toThrow('status is undefined')
  })

  it('refuses a missing or mistyped value', () => {
    expect(at({ vault: undefined })).toThrow('addresses.vault')
    expect(at({ token: '0x22' })).toThrow('addresses.token')
    expect(at({ token: MISTYPED })).toThrow('addresses.token')
    expect(at({ vaultCode: undefined })).toThrow('addresses.vaultCode')
    for (const same of [{ vaultCode: address('11') }, { token: address('11') }])
      expect(at(same)).toThrow('same address')
    expect(at({ token: address('33') })).toThrow('same address')
    expect(other({ addresses: undefined })).toThrow('addresses.vault')
    expect(other({ configId: '0xc0' })).toThrow('"configId"')
    expect(other({ version: 0 })).toThrow('"version"')
    expect(other({ deploymentBlock: 'soon' })).toThrow('"startBlock"')
    expect(other({ deploymentBlock: undefined })).toThrow('"startBlock"')
    expect(other({ deploymentBlock: 0 })).toThrow('deploymentBlock')
  })

  it("takes only the root of an https address as the relay's", () => {
    expect(networkFrom(record, `${RELAY}/`).senderUrl).toBe(RELAY)
    for (const bad of ['http://relay.example', `${RELAY}/relay`, `${RELAY}?a`, 'relay.example'])
      expect(() => networkFrom(record, bad)).toThrow('no path')
    expect(() => networkFrom(record, 'https://app.galeonprotocol.org')).toThrow("app's own")
  })
})

describe('deployment.ts with a vault in it', () => {
  const chain = join(import.meta.dirname, '../src/chain')
  const folder = mkdtempSync(join(tmpdir(), 'deployment-'))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  const source = readFileSync(join(chain, 'deployment.ts'), 'utf8')
  const empty = source
    .replace(/(deployment: Deployment \| undefined = )\{\n[\s\S]*?\n\}/, '$1undefined')
    .replace(/^const (vault|usdc) = .*\n/gm, '')
    .replace("import { galeonVault } from './galeon-vault.js'\n", '')
  const network = networkFrom(record, RELAY)

  it('is code that the build accepts', async () => {
    const file = join(folder, 'deployment.ts')
    writeFileSync(file, withVault(empty, network).replaceAll("'./", `'${chain}/`))
    const written = (await import(/* @vite-ignore */ file)) as { deployment: Deployment }
    expect(written.deployment.network).toEqual(network)
    expect(written.deployment.binding).toBe(galeonVault)
    expect(deployed(written.deployment).network.keystore).toBe(BigInt(address('11')))
  })

  it('replaces an earlier vault and changes nothing else', () => {
    const next = networkFrom({ ...record, deploymentBlock: 5 }, RELAY)
    const twice = withVault(withVault(empty, network), next)
    expect(twice).toBe(withVault(empty, next))
    expect(twice).not.toContain('78000000')
    expect(twice.endsWith(empty.slice(empty.indexOf('/** The deployment, checked.')))).toBe(true)
  })

  it('has nothing that the secret scan takes for a key', () => {
    // Its rule looks for a name such as `token` or `keystore` right before a long value.
    expect(withVault(empty, network)).not.toMatch(/(token|key)\w*\W{1,5}0x/i)
  })

  it('stops if the file was rewritten by hand in another form', () => {
    expect(() => withVault('export const deployment = {}', network)).toThrow('by hand')
    const apart = { ...network, keystore: address('44') }
    expect(() => withVault(empty, apart)).toThrow('keystore')
  })
})

// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs'
import { inspect } from 'node:util'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { describe, expect, it } from 'vitest'
import {
  type VaultConfig,
  H,
  addressOf,
  commitment,
  deriveKeys,
  nullifier,
  ownerPath,
  phraseLanguage,
  planDeposit,
  planOutputs,
  vaultConfig,
} from '../src/index.js'
import { withOwnerKey } from '../src/keys.js'
import { CONFIG, PHRASE } from './fixture.js'
import { rejection } from './helpers.js'

/** Made by vectors/keys.py, which shares no code with this package. */
interface Expected {
  readonly chain: string
  readonly vault: string
  readonly version: string
  readonly index: number
  readonly rotation: number
  readonly path: string
  readonly owner: string
  readonly nk: string
  readonly rk: string
  readonly pub: string
  readonly secret: string
}
const file = new URL('./vectors/keys.json', import.meta.url)
const VECTORS = JSON.parse(readFileSync(file, 'utf8')) as Expected[]
const configOf = (v: Expected): VaultConfig => ({
  ...{ chain: BigInt(v.chain), vault: BigInt(v.vault), version: BigInt(v.version) },
  token: 102n,
})

describe('test values', () => {
  for (const v of VECTORS) {
    const { chain, vault, version, index, rotation } = v
    it(`chain ${chain}, vault ${vault}, version ${version}, ${index}, ${rotation}`, async () => {
      const config = configOf(v)
      const keys = await deriveKeys(PHRASE, config, { index, rotation })
      expect(ownerPath(config, index)).toBe(v.path)
      expect({
        ...{ owner: String(keys.owner), nk: String(keys.nk), rk: String(keys.rk) },
        ...{ pub: keys.registration.pub, secret: String(keys.secret('SELF', 0n)) },
      }).toEqual({ owner: v.owner, nk: v.nk, rk: v.rk, pub: v.pub, secret: v.secret })
      const { nkh, auth, owner } = keys.registration
      expect([nkh, auth, owner]).toEqual([H(keys.nk), H(0n, keys.rk), keys.owner])
      const signer = withOwnerKey(PHRASE, config, { index }, (key) =>
        addressOf(secp256k1.getPublicKey(key))
      )
      expect(signer).toBe(keys.owner)
    })
  }

  it('never gives one address to two vaults that share the first step of the path', async () => {
    // Found by trying addresses. With one step of 31 bits, both had the same owner address.
    const [one, two] = [3447n, 66115n].map((vault) => ({ ...CONFIG, vault }))
    expect(ownerPath(one, 0).split('/')[3]).toBe(ownerPath(two, 0).split('/')[3])
    const owners = await Promise.all([one, two].map((c) => deriveKeys(PHRASE, c)))
    expect(owners[0].owner).not.toBe(owners[1].owner)
  })

  it('gives a commitment and a nullifier their formulas', async () => {
    const { owner } = await deriveKeys(PHRASE, CONFIG)
    const note = { owner, secret: 3n, token: 102n, value: 1_000_000n, label: 7n }
    const cm = H(H(H(owner, 3n), 102n, 1_000_000n, 0n), 7n)
    expect(commitment(note)).toBe(cm)
    expect(nullifier(5n, cm)).toBe(H(5n, cm))
    // Fixed values from before, so that a change of the hash shows too.
    const pinned = {
      owner: 609030175025688022538377666082370893537034261021n,
      secret: 2915561865243871158447919295364848608235282499413412133561177180350359770515n,
    }
    expect(commitment({ ...note, ...pinned })).toBe(
      29290543149029414660456295346124148690268112545302372238050069320051400218690n
    )
  })
})

describe('keys', () => {
  it('shares nothing between two vaults, not even an address', async () => {
    const configs = [
      CONFIG,
      { ...CONFIG, chain: CONFIG.chain + 1n },
      { ...CONFIG, vault: CONFIG.vault + 1n },
      { ...CONFIG, version: CONFIG.version + 1n },
    ]
    const all = await Promise.all(configs.map((c) => deriveKeys(PHRASE, c)))
    const values = all.flatMap((k) => {
      const { owner, auth, nkh, pub } = k.registration
      return [owner, auth, nkh, pub, k.nk, k.rk, k.secret('SELF', 0n)].map(String)
    })
    expect(new Set(values).size).toBe(4 * 7)
    expect(new Set(configs.map((c) => ownerPath(c, 0))).size).toBe(4)
    // The token isn't part of it: a vault has only one.
    const token = await deriveKeys(PHRASE, { ...CONFIG, token: 5n })
    expect(token.registration).toEqual(all[0].registration)
  })

  it('reads Spanish and English phrases and rejects anything else', async () => {
    const english = 'abandon '.repeat(11) + 'about'
    expect(phraseLanguage(PHRASE)).toBe('spanish')
    expect(phraseLanguage(english)).toBe('english')
    expect(await rejection(() => phraseLanguage(PHRASE, 'english'))).toBe('phrase')
    expect(await rejection(() => phraseLanguage('ábaco '.repeat(12).trim()))).toBe('phrase')
    const keys = await deriveKeys(english, CONFIG, { language: 'english' })
    expect(keys.owner).not.toBe((await deriveKeys(PHRASE, CONFIG)).owner)
  })

  it('derives nothing from a phrase with a wrong word', async () => {
    // Twelve real words whose last one doesn't match the rest: a typing mistake.
    const typo = 'ábaco '.repeat(12).trim()
    for (const language of [undefined, 'spanish'] as const) {
      expect(await rejection(() => deriveKeys(typo, CONFIG, { language }))).toBe('phrase')
    }
  })

  it('uses another secret for every deposit and every output', async () => {
    const w = await deriveKeys(PHRASE, CONFIG)
    const [one, two] = [planDeposit(w, 5n, 0n), planDeposit(w, 5n, 1n)]
    const secrets = [one, two].flatMap((p) => [p.note.secret, p.depositSecret])
    expect(new Set(secrets).size).toBe(4)
    const payouts = [w.owner, w.owner, 7n].map((owner) => ({ owner, value: 1n }))
    const outputs = [one, two].flatMap((p) => planOutputs(w, p.note, payouts))
    expect(new Set(outputs.map((n) => n.secret)).size).toBe(6)
  })

  it('never serialises or prints secret keys', async () => {
    const keys = await deriveKeys(PHRASE, CONFIG)
    const text = JSON.stringify(keys) + inspect(keys) + inspect(structuredClone({ ...keys }))
    for (const secret of [keys.nk, keys.rk, keys.secret('SELF', 0n)]) {
      expect(text).not.toContain(secret.toString())
    }
    expect(text).not.toContain('ábaco')
  })

  it('validates the configuration', async () => {
    expect(await rejection(() => vaultConfig({ ...CONFIG, chain: 0n }))).toBe('config chain')
    expect(await rejection(() => vaultConfig({ ...CONFIG, vault: 1n << 160n }))).toBe(
      'config vault'
    )
    expect(await rejection(() => vaultConfig({ ...CONFIG, token: -1n }))).toBe('config token')
    expect(await rejection(() => vaultConfig({ ...CONFIG, version: 0n }))).toBe('config version')
    expect(await rejection(() => vaultConfig({ ...CONFIG, version: 1n << 64n }))).toBe(
      'config version'
    )
    expect(vaultConfig({ ...CONFIG, version: (1n << 64n) - 1n }).version).toBe((1n << 64n) - 1n)
  })
})

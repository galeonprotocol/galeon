// SPDX-License-Identifier: GPL-3.0-or-later
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import {
  type VaultConfig,
  commitment,
  deriveKeys,
  nullifier,
  ownerPath,
  phraseLanguage,
  planDeposit,
  planOutputs,
  vaultConfig,
} from '../src/index.js'
import { CONFIG, PHRASE } from './fixture.js'
import { rejection } from './helpers.js'

interface Expected {
  index: number
  rotation: number
  version: bigint
  owner: bigint
  auth: bigint
  nkh: bigint
  pub: string
  secret: bigint
  commitment: bigint
  nullifier: bigint
}

const base: Expected = {
  index: 0,
  rotation: 0,
  version: 1n,
  owner: 609030175025688022538377666082370893537034261021n,
  auth: 40515779045113831156491325887908595995965654293612561464602056075252461491880n,
  nkh: 25127568964227041186981017649075085156559726605532516911783848955357641729930n,
  pub: '1eb77bd2210f9853de4eb24ad3aa320e0958653ade7c82cb8f7bfa9ca85a9c04',
  secret: 2915561865243871158447919295364848608235282499413412133561177180350359770515n,
  commitment: 29290543149029414660456295346124148690268112545302372238050069320051400218690n,
  nullifier: 40827755219259300255361762064234749768183838873315607127788447025764694040871n,
}

const VECTORS: Expected[] = [
  base,
  {
    ...base,
    rotation: 1,
    auth: 17436974922178883238774204054929161991579256258128773340922700123659966285770n,
  },
  {
    index: 1,
    rotation: 0,
    version: 1n,
    owner: 119591987043537767750477886141123042615216570831n,
    auth: 4554312654468147468542126833086811053007246490885064142752247600170569779146n,
    nkh: 24401626801912132466721151053374311103169523641567696550563129313040055760136n,
    pub: 'af2b03cc839b191bbfe7222ffa4bca5de6661cb84b510e95cc9de120f9cc7016',
    secret: 18580309061857786754048368308671563458120110685811896424685752675796184625634n,
    commitment: 12194504001708771815237136051541079217009745629174971997643062887687500362708n,
    nullifier: 11410427169741022630377754524603518613810776408402622666513221242507475448153n,
  },
  {
    index: 0,
    rotation: 0,
    version: 2n,
    owner: 588010419349252525750964035664370293004111363467n,
    auth: 12079610907513059792703428604980896443957990059412184519150716313198112276540n,
    nkh: 12974869172556833995728182345125878446583716934909998133269151142744397329911n,
    pub: '8cb0adf7dc2b40976f91f2552d841ef245c6d22c79b5faa74f78a2a0dd209c42',
    secret: 46019093151544274872903653963152723114390046865033076510723598550819241194181n,
    commitment: 23276197013135103191738000961362172904561577640780306062852202031437281352752n,
    nullifier: 33632422089942391401202541831172650764834176176347473864969218276427703725051n,
  },
]

describe('test values', () => {
  for (const v of VECTORS) {
    it(`index ${v.index}, rotation ${v.rotation}, version ${v.version}`, async () => {
      const config: VaultConfig = { ...CONFIG, version: v.version }
      const keys = await deriveKeys(PHRASE, config, { index: v.index, rotation: v.rotation })
      const r = keys.registration
      expect({ owner: r.owner, auth: r.auth, nkh: r.nkh, pub: r.pub }).toEqual({
        owner: v.owner,
        auth: v.auth,
        nkh: v.nkh,
        pub: v.pub,
      })
      const secret = keys.secret('SELF', 0n)
      expect(secret).toBe(v.secret)
      const cm = commitment({ owner: keys.owner, secret, token: 102n, value: 1000000n, label: 7n })
      expect(cm).toBe(v.commitment)
      expect(nullifier(keys.nk, cm)).toBe(v.nullifier)
    })
  }
})

describe('keys', () => {
  it('uses the versioned owner path', () => {
    expect(ownerPath(1n, 0)).toBe("m/44'/60'/1001'/0/0")
    expect(ownerPath(2n, 3)).toBe("m/44'/60'/1002'/0/3")
  })

  it('reads Spanish and English phrases and rejects anything else', async () => {
    const english = 'abandon '.repeat(11) + 'about'
    expect(phraseLanguage(PHRASE)).toBe('spanish')
    expect(phraseLanguage(english)).toBe('english')
    expect(await rejection(() => phraseLanguage(PHRASE, 'english'))).toBe('phrase')
    expect(await rejection(() => phraseLanguage('ábaco '.repeat(12).trim()))).toBe('phrase')
    const keys = await deriveKeys(english, CONFIG, { language: 'english' })
    expect(keys.owner).not.toBe(base.owner)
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

  it('binds note secrets to the chain and vault', async () => {
    const a = await deriveKeys(PHRASE, CONFIG)
    const b = await deriveKeys(PHRASE, { ...CONFIG, chain: CONFIG.chain + 1n })
    const c = await deriveKeys(PHRASE, { ...CONFIG, vault: CONFIG.vault + 1n })
    expect(new Set([a, b, c].map((k) => k.secret('SELF', 0n))).size).toBe(3)
    expect(b.registration).toEqual(a.registration)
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
    expect(await rejection(() => vaultConfig({ ...CONFIG, version: 1n << 31n }))).toBe(
      'config version'
    )
  })
})

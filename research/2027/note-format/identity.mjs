// SPDX-License-Identifier: GPL-3.0-or-later
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { HDKey } from '@scure/bip32'
import { mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/spanish.js'
import { kem } from './envelope.mjs'
import { profile, address, hex, uint, domain } from './public.mjs'
import { H, check, reduce } from './field.mjs'

export const bounds = { owner: 3, program: 15, rotation: 15 }
export function bound(name, x) {
  check(Number.isInteger(x) && x >= 0 && x <= bounds[name], 'search limit reached')
  return x
}
export async function identity(phrase, index = 0, rotation = 0, version = profile.version) {
  check(validateMnemonic(phrase, wordlist), 'phrase')
  bound('owner', index)
  const seed = mnemonicToSeedSync(phrase)
  // Each vault version has its own owners and keys, so opening a note in one vault exposes no other.
  const path = `m/44'/60'/${1000n + version}'/0/${index}`
  const node = HDKey.fromMasterSeed(seed).derive(path)
  const owner = address(node.publicKey)
  const salt = Buffer.concat([Buffer.from('GALEON/PPv2/'), uint(version, 8)])
  const app = hkdf(sha256, seed, salt, Buffer.from('galeon-app-v1'), 32)
  const derive = (tag, size, ...parts) =>
    hkdf(sha256, app, uint(index, 4), Buffer.concat([Buffer.from(tag + '\0'), ...parts]), size)
  const scalar = (tag, ...parts) => reduce(derive(tag, 48, ...parts))
  const view = await kem.deriveKeyPair(derive('VIEW', 32, uint(0, 4)))
  const pub = hex(await kem.serializePublicKey(view.publicKey))
  const nk = scalar('NK')
  const rk = scalar('RK', uint(bound('rotation', rotation), 8))
  const registration = { owner, auth: H(0n, rk), nkh: H(nk), pub }
  return {
    owner,
    nk,
    rk,
    view,
    registration,
    rotation,
    signing: node.privateKey,
    secret: (tag, ...args) => scalar(tag, domain(profile), ...args.map((x) => uint(x, 32))),
  }
}
export const grantSecret = (w, program, person, period, slot) =>
  w.secret('PAY', bound('program', program), person, period, slot)

import { createHash, pbkdf2Sync } from 'node:crypto'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { HDKey } from '@scure/bip32'
import { entropyToMnemonic } from '@scure/bip39'
import { wordlist as french } from '@scure/bip39/wordlists/french.js'
import { wordlist as spanish } from '@scure/bip39/wordlists/spanish.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  deriveStealthKeysFromMnemonic,
  deriveStealthKeysFromSeed,
  stealthKeyPaths,
} from './seed-keys'
import { formatStealthMetaAddress } from './meta-address'
import { deriveErc5564StealthPrivateKey, generateErc5564StealthAddress } from './erc5564'
import { bytesToHex, hexToBytes } from './utils'

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

/** BIP-39 seed of MNEMONIC with passphrase "TREZOR" (BIP-39 reference vectors). */
const TREZOR_SEED =
  'c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04'

describe('stealthKeyPaths', () => {
  it('documents the hardened paths', () => {
    expect(stealthKeyPaths()).toEqual({
      spending: "m/5564'/60'/0'/0'",
      viewing: "m/5564'/60'/0'/1'",
    })
    expect(stealthKeyPaths(7).viewing).toBe("m/5564'/60'/7'/1'")
  })

  it.each([-1, 1.5, 2 ** 31, Number.NaN])('rejects account %s', (account) => {
    expect(() => stealthKeyPaths(account)).toThrow('Account')
  })
})

describe('deriveStealthKeysFromMnemonic', () => {
  it('derives the pinned keys for account 0', () => {
    const keys = deriveStealthKeysFromMnemonic(MNEMONIC)
    expect(bytesToHex(keys.spendingPrivateKey)).toBe(
      '332ad43806153a75b59843b93b8e885bad42c69828abd6aa5b6c9400830505a6'
    )
    expect(bytesToHex(keys.viewingPrivateKey)).toBe(
      '997030b808c0a70ccb9fe7e647a7790db53ee5baa333870fc6a20582b94013f1'
    )
    expect(formatStealthMetaAddress(keys.spendingPublicKey, keys.viewingPublicKey, 8453)).toBe(
      'st:base:0x027346ef4cc9362fe4c90ba060cc341eab788046139db0626e1b17908aed6c644102fc10565657ef01035e3197e43fdcbdc4017c8556cb8d43bcae7f68aa79f0d1b4'
    )
  })

  it('derives the pinned keys for account 1', () => {
    const keys = deriveStealthKeysFromMnemonic(MNEMONIC, '', { account: 1 })
    expect(bytesToHex(keys.spendingPrivateKey)).toBe(
      'caa9997c5092f0770c5e27421b7d03b16b31a8906959728766062e8eedd04652'
    )
    expect(bytesToHex(keys.viewingPrivateKey)).toBe(
      '6ddc66ace98ba7ab4206a737fc6f4fdd5f678e19600070fcf94b61ba4af81941'
    )
  })

  it('matches deriving from the BIP-39 reference seed', () => {
    const fromMnemonic = deriveStealthKeysFromMnemonic(MNEMONIC, 'TREZOR')
    const fromSeed = deriveStealthKeysFromSeed(hexToBytes(TREZOR_SEED))
    expect(fromMnemonic).toEqual(fromSeed)
    expect(bytesToHex(fromSeed.spendingPrivateKey)).toBe(
      'a7d45dce48fd659d1a57b22c2e78a9321f31bbceb5482441bdb6314efff64771'
    )
  })

  it('ignores extra whitespace in the phrase', () => {
    const spaced = `  ${MNEMONIC.split(' ').join('   ')}\n`
    expect(deriveStealthKeysFromMnemonic(spaced)).toEqual(deriveStealthKeysFromMnemonic(MNEMONIC))
  })

  it('rejects an invalid phrase', () => {
    const badChecksum = MNEMONIC.replace(/about$/, 'abandon')
    expect(() => deriveStealthKeysFromMnemonic(badChecksum)).toThrow('Invalid BIP-39 mnemonic')
    expect(() => deriveStealthKeysFromMnemonic('not a mnemonic')).toThrow('Invalid BIP-39')
  })

  it('gives independent keys per account and passphrase', () => {
    const a = deriveStealthKeysFromMnemonic(MNEMONIC)
    const b = deriveStealthKeysFromMnemonic(MNEMONIC, '', { account: 1 })
    const c = deriveStealthKeysFromMnemonic(MNEMONIC, 'other')
    const spending = new Set([a, b, c].map((k) => bytesToHex(k.spendingPrivateKey)))
    expect(spending.size).toBe(3)
    expect(bytesToHex(a.spendingPrivateKey)).not.toBe(bytesToHex(a.viewingPrivateKey))
  })
})

describe('Spanish phrases', () => {
  // Entropy with accented words in its phrase, so normalization is exercised
  const phrase = entropyToMnemonic(new Uint8Array(16).fill(0), spanish)

  it('uses the BIP-39 Spanish list, byte for byte', () => {
    const file = `${spanish.join('\n')}\n`
    expect(createHash('sha256').update(file).digest('hex')).toBe(
      '46846a5a0139d1e3cb77293e521c2865f7bcdb82c44e8d0a06a2cd0ecba48c0b'
    )
  })

  it('derives the keys of the seed that Node computes for the same phrase', () => {
    expect(phrase.normalize('NFC')).toMatch(/[áéíóúñ]/)
    const seed = pbkdf2Sync(phrase.normalize('NFKD'), 'mnemonicclave', 2048, 64, 'sha512')
    const expected = deriveStealthKeysFromSeed(new Uint8Array(seed))
    expect(deriveStealthKeysFromMnemonic(phrase, 'clave')).toEqual(expected)
  })

  it('gives the same keys for composed and decomposed accents', () => {
    const composed = deriveStealthKeysFromMnemonic(phrase.normalize('NFC'))
    expect(deriveStealthKeysFromMnemonic(phrase.normalize('NFD'))).toEqual(composed)
  })

  it('rejects a bad checksum and other languages', () => {
    const words = phrase.split(' ')
    const badChecksum = [...words.slice(0, -1), words[0]].join(' ')
    expect(() => deriveStealthKeysFromMnemonic(badChecksum)).toThrow('English or Spanish')
    const other = entropyToMnemonic(new Uint8Array(16).fill(7), french)
    expect(() => deriveStealthKeysFromMnemonic(other)).toThrow('English or Spanish')
  })
})

describe('clearing secrets', () => {
  afterEach(() => vi.restoreAllMocks())

  it('clears the seed it computes from a phrase', () => {
    const fromSeed = vi.spyOn(HDKey, 'fromMasterSeed')
    deriveStealthKeysFromMnemonic(MNEMONIC)
    expect(fromSeed).toHaveBeenCalledTimes(1)
    expect(fromSeed.mock.calls[0][0]).toEqual(new Uint8Array(64))
  })

  it('clears the root and every derived node, and leaves the returned keys intact', () => {
    const roots = vi.spyOn(HDKey, 'fromMasterSeed')
    const children = vi.spyOn(HDKey.prototype, 'deriveChild')
    const keys = deriveStealthKeysFromMnemonic(MNEMONIC)
    const nodes = [...roots.mock.results, ...children.mock.results].map((r) => r.value as HDKey)
    expect(nodes).toHaveLength(9)
    expect(nodes.every((node) => node.privateKey === null)).toBe(true)
    expect(secp256k1.getPublicKey(keys.spendingPrivateKey, true)).toEqual(keys.spendingPublicKey)
  })

  it('leaves a seed the caller passed untouched', () => {
    const seed = hexToBytes(TREZOR_SEED)
    deriveStealthKeysFromSeed(seed)
    expect(bytesToHex(seed)).toBe(TREZOR_SEED)
  })
})

describe('deriveStealthKeysFromSeed', () => {
  it('returns public keys that match the private keys', () => {
    const keys = deriveStealthKeysFromSeed(hexToBytes(TREZOR_SEED))
    expect(keys.spendingPublicKey).toEqual(secp256k1.getPublicKey(keys.spendingPrivateKey, true))
    expect(keys.viewingPublicKey).toEqual(secp256k1.getPublicKey(keys.viewingPrivateKey, true))
  })

  it.each([0, 15, 65])('rejects a %i-byte seed', (length) => {
    expect(() => deriveStealthKeysFromSeed(new Uint8Array(length))).toThrow('Seed')
  })

  it('round-trips an ERC-5564 payment', () => {
    const keys = deriveStealthKeysFromMnemonic(MNEMONIC)
    const metaAddress = formatStealthMetaAddress(
      keys.spendingPublicKey,
      keys.viewingPublicKey,
      84532
    )
    const sent = generateErc5564StealthAddress(metaAddress, 84532)
    const received = deriveErc5564StealthPrivateKey(
      sent.ephemeralPublicKey,
      keys.spendingPrivateKey,
      keys.viewingPrivateKey
    )
    expect(received.stealthAddress).toBe(sent.stealthAddress)
  })
})

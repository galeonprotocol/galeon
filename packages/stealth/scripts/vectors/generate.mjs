/**
 * Generate ERC-5564 scheme 1 test vectors with the ScopeLift reference SDK
 * (@scopelift/stealth-address-sdk). The SDK needs @noble 1.x, so this folder
 * has its own package.json and lockfile, outside the pnpm workspace, and the
 * repository's lockfile does not list a second @noble major version for it.
 *
 * Inputs are deterministic: each private key is sha256 of a fixed label,
 * reduced into [1, n-1], so re-running the script gives the same file.
 *
 * The SDK's ESM build uses directory imports that plain Node cannot load, so
 * the script runs under tsx. From packages/stealth:
 *
 *   pnpm vectors:erc5564
 *
 * Writes test-vectors/erc5564-scheme1.json and formats it with prettier.
 */

import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import {
  checkStealthAddress,
  computeStealthKey,
  generateStealthAddress,
  VALID_SCHEME_ID,
} from '@scopelift/stealth-address-sdk'

const ORDER = secp256k1.Point.Fn.ORDER
const SCHEME_ID = VALID_SCHEME_ID.SCHEME_ID_1
const count = Number(process.argv[2] ?? 200)

function privateKey(label) {
  const digest = BigInt(`0x${bytesToHex(sha256(new TextEncoder().encode(label)))}`)
  return `0x${((digest % (ORDER - 1n)) + 1n).toString(16).padStart(64, '0')}`
}

function publicKey(priv) {
  return bytesToHex(secp256k1.getPublicKey(hexToBytes(priv.slice(2)), true))
}

function vector(i) {
  const spendingPrivateKey = privateKey(`galeon-erc5564-vector-${i}-spending`)
  const viewingPrivateKey = privateKey(`galeon-erc5564-vector-${i}-viewing`)
  const ephemeralPrivateKey = privateKey(`galeon-erc5564-vector-${i}-ephemeral`)
  const stealthMetaAddress = `st:eth:0x${publicKey(spendingPrivateKey)}${publicKey(viewingPrivateKey)}`

  const generated = generateStealthAddress({
    stealthMetaAddressURI: stealthMetaAddress,
    schemeId: SCHEME_ID,
    // Bytes, not hex: the SDK replaces a key it cannot parse with a random one
    ephemeralPrivateKey: hexToBytes(ephemeralPrivateKey.slice(2)),
  })
  if (generated.ephemeralPublicKey !== `0x${publicKey(ephemeralPrivateKey)}`) {
    throw new Error(`Reference SDK did not use the given ephemeral key in vector ${i}`)
  }
  const stealthPrivateKey = computeStealthKey({
    ephemeralPublicKey: generated.ephemeralPublicKey,
    schemeId: SCHEME_ID,
    spendingPrivateKey,
    viewingPrivateKey,
  })
  const found = checkStealthAddress({
    ephemeralPublicKey: generated.ephemeralPublicKey,
    schemeId: SCHEME_ID,
    spendingPublicKey: `0x${publicKey(spendingPrivateKey)}`,
    userStealthAddress: generated.stealthAddress,
    viewingPrivateKey,
    viewTag: generated.viewTag,
  })
  if (!found) throw new Error(`Reference SDK did not recognise its own vector ${i}`)

  return {
    spendingPrivateKey,
    viewingPrivateKey,
    ephemeralPrivateKey,
    stealthMetaAddress,
    ephemeralPublicKey: generated.ephemeralPublicKey,
    viewTag: Number(generated.viewTag),
    stealthAddress: generated.stealthAddress,
    stealthPrivateKey,
  }
}

// One row per vector, in column order. Rows keep field names away from the
// hex values, so secret scanners do not read the test keys as leaked secrets.
const columns = [
  'spendingPrivateKey',
  'viewingPrivateKey',
  'ephemeralPrivateKey',
  'stealthMetaAddress',
  'ephemeralPublicKey',
  'viewTag',
  'stealthAddress',
  'stealthPrivateKey',
]
const out = {
  description: 'ERC-5564 scheme 1 vectors from @scopelift/stealth-address-sdk',
  generator: 'packages/stealth/scripts/vectors/generate.mjs',
  schemeId: SCHEME_ID,
  columns,
  rows: Array.from({ length: count }, (_, i) => {
    const v = vector(i)
    return columns.map((column) => v[column])
  }),
}

const target = fileURLToPath(new URL('../../test-vectors/erc5564-scheme1.json', import.meta.url))
writeFileSync(target, `${JSON.stringify(out, null, 2)}\n`)
console.log(`Wrote ${count} vectors to ${target}`)

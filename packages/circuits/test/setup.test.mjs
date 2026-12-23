// SPDX-License-Identifier: GPL-3.0-or-later
// Makes a real setup for the smallest circuit, checks it, and then breaks it in every way the
// check must catch. The three circuits together take minutes and run in the setup workflow.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { powersOfTau, zKey } from 'snarkjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkSetup } from '../src/check.mjs'
import { circomBuild } from '../src/circom.mjs'
import { NOTE_TAG, R1CS, buildCircuits } from '../src/circuits.mjs'
import { download, readJson, sha256, work } from '../src/files.mjs'
import { PHASE1, makeSetup, powerFor, setupFiles, writeManifest } from '../src/setup.mjs'
import { H } from '@galeon/wallet-core'
import { alterations, cases, prove, verify, vkeyIn } from './cases.mjs'

const names = ['deposit']
let root, good, other

beforeAll(async () => {
  mkdirSync(work, { recursive: true })
  root = mkdtempSync(join(work, 'test-'))
  good = join(root, 'good')
  other = join(root, 'other')
  await makeSetup(good, { names, run: 1 })
  await makeSetup(other, { names })
})
afterAll(async () => {
  rmSync(root, { recursive: true, force: true })
  await globalThis.curve_bls12381?.terminate()
})

/** Swaps two neighbouring G1 points in a section of a snarkjs file, so both stay valid. */
function swapPoints(path, section, first) {
  const bytes = readFileSync(path)
  let at = 12
  while (bytes.readUInt32LE(at) !== section) at += 12 + Number(bytes.readBigUInt64LE(at + 4))
  at += 12 + 96 * first
  const [a, b] = [bytes.subarray(at, at + 96), bytes.subarray(at + 96, at + 192)]
  expect(a.equals(b)).toBe(false)
  Buffer.concat([b, a]).copy(bytes, at)
  writeFileSync(path, bytes)
}

let copies = 0
const copy = () => {
  const folder = join(root, 'copy' + ++copies)
  cpSync(good, folder, { recursive: true })
  return folder
}
/** Checks `folder` against its own manifest, rewritten so that every hash matches. */
const checkRehashed = (folder) => {
  writeManifest(folder, readJson(join(folder, 'manifest.json')).circuits)
  return checkSetup(folder, { reference: folder, names })
}

describe('a setup', () => {
  it('passes its own check and holds only the listed files', async () => {
    const steps = []
    const log = (text) => steps.push(text)
    const manifest = await checkSetup(good, { reference: good, names, log })
    expect(manifest.run).toBe(1)
    expect(Object.keys(manifest.files)).toEqual(setupFiles(names))
    expect(steps).toHaveLength(4)
  })

  it('gives a key that proves, and that refuses altered proofs', async () => {
    const real = await prove(good, 'deposit')
    const vkey = vkeyIn(good, 'deposit')
    expect(real.publicSignals).toEqual(Object.values(cases.deposit.signals).map(String))
    expect(await verify(vkey, real)).toBe(true)
    for (const [name, altered] of Object.entries(alterations(vkey, real))) {
      expect(await verify(vkey, altered), name).toBe(false)
    }
    expect(await verify(vkeyIn(other, 'deposit'), real)).toBe(false)
  })

  it('uses new secret values each time', () => {
    expect(sha256(join(good, PHASE1))).not.toBe(sha256(join(other, PHASE1)))
    const [a, b] = [good, other].map((folder) => vkeyIn(folder, 'deposit'))
    expect(a.vk_alpha_1).not.toEqual(b.vk_alpha_1)
    expect(a.vk_delta_2).not.toEqual(b.vk_delta_2)
  })

  it('never overwrites another one', async () => {
    await expect(makeSetup(good, { names })).rejects.toThrow('is not empty')
  })
})

describe('the check refuses', () => {
  it.each(setupFiles(names))('one changed byte in %s', async (file) => {
    const folder = copy()
    const bytes = readFileSync(join(folder, file))
    bytes[bytes.length >> 1] ^= 1
    writeFileSync(join(folder, file), bytes)
    await expect(checkSetup(folder, { reference: good, names })).rejects.toThrow(
      'does not match the manifest'
    )
  })

  it('a missing file, and a manifest that lists other files', async () => {
    const folder = copy()
    rmSync(join(folder, PHASE1))
    await expect(checkSetup(folder, { reference: good, names })).rejects.toThrow('missing')
    await expect(checkSetup(good, { reference: good })).rejects.toThrow('exactly the setup files')
  })

  it('another circuit, even with matching hashes', async () => {
    const folder = copy()
    writeFileSync(join(folder, 'deposit.wasm'), 'other')
    await expect(checkRehashed(folder)).rejects.toThrow('after a rebuild')
  })

  it('public signals in another order', async () => {
    const folder = copy()
    const path = join(folder, 'manifest.json')
    const manifest = readJson(path)
    manifest.circuits.deposit.signals.reverse()
    writeFileSync(path, JSON.stringify(manifest))
    await expect(checkRehashed(folder)).rejects.toThrow('does not describe the rebuilt circuits')
  })

  it('a manifest with another tool or curve, and a file nobody listed', async () => {
    const folder = copy()
    const path = join(folder, 'manifest.json')
    const manifest = readJson(path)
    for (const field of ['circom', 'snarkjs', 'curve']) {
      writeFileSync(path, JSON.stringify({ ...manifest, [field]: 'other' }))
      await expect(checkSetup(folder, { reference: folder, names })).rejects.toThrow(field)
    }
    writeFileSync(join(folder, 'extra'), '')
    await expect(checkSetup(folder, { reference: good, names })).rejects.toThrow('unexpected extra')
  })

  it.each([
    ['the L points of the key', 'deposit.zkey', 8, 0, 'does not come from this circuit'],
    ['the H points of the key', 'deposit.zkey', 9, 0, 'does not come from this circuit'],
    ['the powers in phase 1', PHASE1, 2, 2, 'phase 1 is not valid'],
    ['the prepared points in phase 1', PHASE1, 12, 1, 'phase 1 is not valid'],
  ])('%s in another order, even with matching hashes', async (_, file, section, first, error) => {
    const folder = copy()
    swapPoints(join(folder, file), section, first)
    await expect(checkRehashed(folder)).rejects.toThrow(error)
  })

  it('a phase 1 without a contribution', async () => {
    const folder = copy()
    const start = join(root, 'start.ptau')
    const power = readJson(join(good, 'manifest.json')).phase1Power
    await powersOfTau.newAccumulator(globalThis.curve_bls12381, power, start)
    rmSync(join(folder, PHASE1))
    await powersOfTau.preparePhase2(start, join(folder, PHASE1))
    await expect(checkRehashed(folder)).rejects.toThrow('phase 1 is not valid')
  })

  it('a key made from another phase 1', async () => {
    const folder = copy()
    for (const file of ['deposit.zkey', 'deposit.vkey.json']) {
      cpSync(join(other, file), join(folder, file))
    }
    await expect(checkRehashed(folder)).rejects.toThrow('does not come from this circuit')
  })

  it('a key without a phase 2 contribution', async () => {
    const folder = copy()
    const [r1cs, ptau, zkey] = ['deposit.r1cs', PHASE1, 'deposit.zkey'].map((x) => join(folder, x))
    rmSync(zkey)
    await zKey.newZKey(r1cs, ptau, zkey)
    await expect(checkRehashed(folder)).rejects.toThrow('has no phase 2 contribution')
  })

  it('a verification key of another proving key', async () => {
    const folder = copy()
    cpSync(join(other, 'deposit.vkey.json'), join(folder, 'deposit.vkey.json'))
    await expect(checkRehashed(folder)).rejects.toThrow('does not belong to the proving key')
  })
})

describe('the build', () => {
  it('gives the three pinned circuits', async () => {
    const target = join(root, 'circuits')
    const built = await buildCircuits(target)
    for (const [name, { signals }] of Object.entries(built)) {
      expect(sha256(join(target, name + '.r1cs'))).toBe(R1CS[name])
      expect(signals).toEqual(Object.keys(cases[name].signals))
    }
    expect(Object.keys(built)).toEqual(Object.keys(R1CS))
    expect(powerFor(built)).toBe(16)
  })

  it('uses the note tag of the BLS12-381 field', () => {
    expect(BigInt(NOTE_TAG)).toBe(
      H(BigInt('0x' + Buffer.from('privacy_pools_note').toString('hex')))
    )
  })

  it('refuses a download with another hash and a computer without a circom release', () => {
    writeFileSync(join(work, 'downloads', 'wrong'), 'wrong')
    expect(() => download('wrong', 'https://example.invalid/', '00')).toThrow('expected SHA-256 00')
    rmSync(join(work, 'downloads', 'wrong'))
    expect(circomBuild('darwin', 'arm64')[0]).toBe('circom-macos-amd64')
    expect(() => circomBuild('linux', 'arm64')).toThrow('no release for linux arm64')
  })
})

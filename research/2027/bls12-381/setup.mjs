// SPDX-License-Identifier: GPL-3.0-or-later
// Converts Midnight's public setup for PLONK circuits with up to 2^16 rows.
// This checks the download hash and one pairing, not the setup's ceremony.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { buildBls12381 } from 'ffjavascript'
import { download } from './common.mjs'

const url = 'https://srs.midnight.network/midnight-powers-of-tau-2p25'
const power = 16
const u32 = (x) => {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(x)
  return bytes
}
const section = (id, data) => Buffer.concat([u32(id), u32(data.length), u32(0), data])

export async function convert(target) {
  const parts = [
    [
      'midnight-g1',
      '9162a5cf8abcdfb5fe9374a238335380ec4b06c1c124b49a91a683bee9ac3e5b',
      '0-12582911',
    ],
    [
      'midnight-g2',
      '928d9a4132748fa07e7f0a15a5fc0acfa30269fa8ab0b420b9ee13a61b2e500c',
      '3221225472-3221225855',
    ],
  ].map(([name, pin, range]) => new Uint8Array(readFileSync(download(name, url, pin, range))))
  const curve = await buildBls12381()
  const { G1, G2, q } = curve
  const g1 = await G1.batchUtoLEM(parts[0])
  const g2 = await G2.batchUtoLEM(parts[1])
  assert(G1.eq(g1.slice(0, 96), G1.oneAffine))
  assert(G2.eq(g2.slice(0, 192), G2.oneAffine))
  const tau = g1.slice(96, 192)
  assert(await curve.pairingEq(g1.slice(0, 96), g2.slice(192), G1.neg(tau), g2.slice(0, 192)))

  const lagrange = []
  for (let i = 0; i <= power; i++) {
    lagrange.push(await G1.lagrangeEvaluations(g1.slice(0, 96 * 2 ** i), 'affine', 'affine'))
  }
  const prime = Buffer.from(q.toString(16).padStart(96, '0'), 'hex').reverse()
  const header = section(1, Buffer.concat([u32(48), prime, u32(power), u32(25)]))
  const sections = [header, section(2, g1.slice(0, -96)), section(3, g2)]
  sections.push(section(12, Buffer.concat(lagrange)))
  writeFileSync(target, Buffer.concat([Buffer.from('ptau'), u32(1), u32(4), ...sections]))
  await curve.terminate()
}

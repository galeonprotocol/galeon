// SPDX-License-Identifier: GPL-3.0-or-later
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { keyFile, pinnedHash } from '../scripts/lib/keys.js'

it('hands out a circuit file only if it is the published one', () => {
  expect(keyFile('deposit.zkey')).toMatch(/deposit\.zkey$/)
  const folder = mkdtempSync(join(tmpdir(), 'keys-'))
  expect(() => keyFile('deposit.zkey', folder)).toThrow('deposit.zkey is missing')
  writeFileSync(join(folder, 'deposit.zkey'), 'another key')
  expect(() => keyFile('deposit.zkey', folder)).toThrow('is not the published file')
  expect(() => pinnedHash('other.zkey')).toThrow('has no other.zkey')
  rmSync(folder, { recursive: true })
})

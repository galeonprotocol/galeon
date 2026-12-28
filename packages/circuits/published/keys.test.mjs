// SPDX-License-Identifier: GPL-3.0-or-later
// Proves with the downloaded proving keys and verifies with the committed verification keys.
//   KEYS=<folder> pnpm --filter @galeon/circuits test:keys     (default: .work/keys)
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CIRCUITS } from '../src/circuits.mjs'
import { committed, work } from '../src/files.mjs'
import { alterations, cases, prove, verify, vkeyIn } from '../test/cases.mjs'

const path = (value) => resolve(process.env.INIT_CWD ?? '', value)
const folder = path(process.env.KEYS ?? join(work, 'keys'))
const reference = path(process.env.REFERENCE ?? committed)

describe.each(CIRCUITS)('proving key for %s', (name) => {
  it('makes a proof the committed key accepts, and refuses altered ones', async () => {
    const vkey = vkeyIn(reference, name)
    const real = await prove(folder, name)
    expect(real.publicSignals).toEqual(Object.values(cases[name].signals).map(String))
    expect(await verify(vkey, real)).toBe(true)
    for (const [what, altered] of Object.entries(alterations(vkey, real))) {
      expect(await verify(vkey, altered), what).toBe(false)
    }
  })
})

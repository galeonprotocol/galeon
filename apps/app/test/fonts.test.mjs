// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, it } from 'vitest'
import { FONTS } from '../../site/scripts/fetch-fonts.mjs'
import { APP_FONTS } from '../scripts/fonts.mjs'

it('takes three of the official files, unchanged and outside the repository', () => {
  expect(APP_FONTS.map(({ dest }) => dest)).toEqual([
    'public/fonts/switzer-300.woff2',
    'public/fonts/switzer-400.woff2',
    'public/fonts/switzer-500.woff2',
  ])
  for (const { entry, sha256 } of APP_FONTS) {
    expect(FONTS.find((font) => font.entry === entry)?.sha256).toBe(sha256)
  }
})

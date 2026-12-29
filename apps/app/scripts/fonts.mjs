// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Downloads Switzer, the font of the titles and digits, from Fontshare. Optional: without it the app uses its
 * open font. Whoever runs this accepts the ITF Free Font License
 * (https://www.fontshare.com/licenses/itf-ffl), which allows hosting the files on one's own site,
 * unchanged, and forbids passing them on: not in a repository, and not in a build for others.
 */
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { FONTS, fetchFonts } from '../../site/scripts/fetch-fonts.mjs'

const APP = join(fileURLToPath(import.meta.url), '../..')
const NAMES = {
  'Switzer-Light.woff2': 'switzer-300.woff2',
  'Switzer-Regular.woff2': 'switzer-400.woff2',
  'Switzer-Medium.woff2': 'switzer-500.woff2',
}

/** The same official files and hashes as the site, under the names the app serves. */
export const APP_FONTS = Object.entries(NAMES).map(([official, name]) => {
  const font = FONTS.find(({ entry }) => entry.endsWith(`/${official}`))
  if (!font) throw new Error(`${official} is not in the site's list`)
  return { ...font, dest: `public/fonts/${name}` }
})

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const downloaded = await fetchFonts({ root: APP, fonts: APP_FONTS })
  console.log(downloaded ? 'Switzer downloaded and verified.' : 'Switzer present and verified.')
}

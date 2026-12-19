/**
 * Downloads Switzer from Fontshare before the site builds. The ITF Free Font
 * License lets us self-host the fonts on our website but not distribute them
 * through a repository, so they are not committed. The official files are
 * extracted unchanged and checked against the SHA-256 hashes below; any
 * download failure or mismatch stops the build.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inflateRawSync } from 'node:zlib'

export const PACKAGE_URL = 'https://api.fontshare.com/v2/fonts/download/switzer'

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..')
const WEB = 'Switzer_Complete/Fonts/WEB/fonts/'

/** Page weights 300, 400 and 500 in WOFF2; 300 and 400 in WOFF for the social cards. */
export const FONTS = [
  {
    entry: WEB + 'Switzer-Light.woff2',
    dest: 'app/fonts/Switzer-Light.woff2',
    sha256: '9c05e476f19e546862980b9f5c351dff8de8d48a001c7b66f6d238b68d1f3fd7',
  },
  {
    entry: WEB + 'Switzer-Regular.woff2',
    dest: 'app/fonts/Switzer-Regular.woff2',
    sha256: 'aefa3d21af6adb6dd53246ff86e1d8e7eaf36a8d792dd59136cced309e3c8862',
  },
  {
    entry: WEB + 'Switzer-Medium.woff2',
    dest: 'app/fonts/Switzer-Medium.woff2',
    sha256: '2ea341e35c0d0d00c13adec869b573297d25326140ca40fbe354a9bee468808e',
  },
  {
    entry: WEB + 'Switzer-Light.woff',
    dest: 'lib/og/fonts/Switzer-Light.woff',
    sha256: '446130bc7a81283889a05465a017b6efc2f01c0f5389d768e99d4e1eb12af5aa',
  },
  {
    entry: WEB + 'Switzer-Regular.woff',
    dest: 'lib/og/fonts/Switzer-Regular.woff',
    sha256: '9b9f735570c08be0b3f4b1c93576ce0484cf3074556b43d843b5eb32f539731a',
  },
]

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

/** Throws unless the data has the expected hash. */
export function verify(name, data, expected) {
  const actual = sha256(data)
  if (actual !== expected) {
    throw new Error(`${name}: SHA-256 ${actual} does not match the recorded ${expected}`)
  }
}

function findEndOfCentralDirectory(zip) {
  const stop = Math.max(0, zip.length - 0xffff - 22)
  for (let i = zip.length - 22; i >= stop; i--) {
    if (zip.readUInt32LE(i) === EOCD_SIGNATURE) return i
  }
  throw new Error('Not a zip archive: end of central directory not found')
}

function inflateEntry(zip, header) {
  if (zip.readUInt32LE(header.offset) !== LOCAL_SIGNATURE) {
    throw new Error(`${header.name}: bad local header`)
  }
  const start =
    header.offset + 30 + zip.readUInt16LE(header.offset + 26) + zip.readUInt16LE(header.offset + 28)
  const raw = zip.subarray(start, start + header.compressedSize)
  if (header.method === 0) return Buffer.from(raw)
  if (header.method === 8) return inflateRawSync(raw)
  throw new Error(`${header.name}: unsupported compression method ${header.method}`)
}

/** Reads the named entries from a zip archive (stored or deflated, no ZIP64). */
export function readZipEntries(zip, names) {
  const eocd = findEndOfCentralDirectory(zip)
  const count = zip.readUInt16LE(eocd + 10)
  let pos = zip.readUInt32LE(eocd + 16)
  const wanted = new Set(names)
  const found = new Map()
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(pos) !== CENTRAL_SIGNATURE)
      throw new Error('Corrupt zip central directory')
    const nameLength = zip.readUInt16LE(pos + 28)
    const name = zip.toString('utf8', pos + 46, pos + 46 + nameLength)
    if (wanted.has(name)) {
      const header = {
        name,
        method: zip.readUInt16LE(pos + 10),
        compressedSize: zip.readUInt32LE(pos + 20),
        size: zip.readUInt32LE(pos + 24),
        offset: zip.readUInt32LE(pos + 42),
      }
      const data = inflateEntry(zip, header)
      if (data.length !== header.size) throw new Error(`${name}: size mismatch`)
      found.set(name, data)
    }
    pos += 46 + nameLength + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32)
  }
  const missing = names.filter((name) => !found.has(name))
  if (missing.length > 0) throw new Error(`Missing from the package: ${missing.join(', ')}`)
  return found
}

async function isPresent({ dest, sha256: expected }, root) {
  try {
    return sha256(await readFile(join(root, dest))) === expected
  } catch {
    return false
  }
}

async function download(url, attempts = 3) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`Download of ${url} failed after ${attempts} attempts: ${lastError.message}`)
}

/** Writes the fonts under root, skipping the download when every file is already valid. */
export async function fetchFonts({ root = SITE, url = PACKAGE_URL, fonts = FONTS } = {}) {
  const present = await Promise.all(fonts.map((font) => isPresent(font, root)))
  if (present.every(Boolean)) return false
  const entries = readZipEntries(
    await download(url),
    fonts.map((font) => font.entry)
  )
  for (const font of fonts) verify(font.entry, entries.get(font.entry), font.sha256)
  for (const font of fonts) {
    const path = join(root, font.dest)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, entries.get(font.entry))
  }
  return true
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const downloaded = await fetchFonts()
    console.log(
      downloaded
        ? 'Switzer downloaded from Fontshare and verified.'
        : 'Switzer present and verified.'
    )
  } catch (error) {
    console.error(`Could not fetch Switzer: ${error.message}`)
    process.exit(1)
  }
}

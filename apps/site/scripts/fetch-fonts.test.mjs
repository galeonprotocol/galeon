import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { FONTS, fetchFonts, readZipEntries, sha256 } from './fetch-fonts.mjs'

/** Builds a zip with one stored and one deflated entry. CRCs are left at zero: the reader does not check them. */
function makeZip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [index, [name, content]] of files.entries()) {
    const method = index % 2 === 0 ? 0 : 8
    const data = method === 0 ? content : deflateRawSync(content)
    const nameBytes = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(content.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(content.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, data)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

const light = Buffer.from('light font bytes '.repeat(20))
const regular = Buffer.from('regular font bytes '.repeat(20))
const zip = makeZip([
  ['pkg/Light.woff2', light],
  ['pkg/Regular.woff', regular],
])
const fonts = [
  { entry: 'pkg/Light.woff2', dest: 'app/fonts/Light.woff2', sha256: sha256(light) },
  { entry: 'pkg/Regular.woff', dest: 'lib/og/fonts/Regular.woff', sha256: sha256(regular) },
]

async function withServer(body, run) {
  let hits = 0
  const server = createServer((request, response) => {
    hits++
    if (body === null) response.writeHead(404).end()
    else response.writeHead(200, { 'content-type': 'application/zip' }).end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const root = await mkdtemp(join(tmpdir(), 'fetch-fonts-'))
  try {
    await run({ url: `http://127.0.0.1:${server.address().port}/`, root, hits: () => hits })
  } finally {
    server.close()
    await rm(root, { recursive: true, force: true })
  }
}

test('read stored and deflated entries and reject a missing one', () => {
  const entries = readZipEntries(zip, ['pkg/Light.woff2', 'pkg/Regular.woff'])
  assert.deepEqual(entries.get('pkg/Light.woff2'), light)
  assert.deepEqual(entries.get('pkg/Regular.woff'), regular)
  assert.throws(() => readZipEntries(zip, ['pkg/Medium.woff2']), /Missing.*Medium/)
  assert.throws(() => readZipEntries(Buffer.alloc(64), ['x']), /Not a zip/)
})

test('write verified fonts once and skip the download when they are present', async () => {
  await withServer(zip, async ({ url, root, hits }) => {
    assert.equal(await fetchFonts({ root, url, fonts }), true)
    assert.deepEqual(await readFile(join(root, 'app/fonts/Light.woff2')), light)
    assert.deepEqual(await readFile(join(root, 'lib/og/fonts/Regular.woff')), regular)
    assert.equal(await fetchFonts({ root, url, fonts }), false)
    assert.equal(hits(), 1)
  })
})

test('fail on a hash mismatch without writing any font', async () => {
  const altered = [fonts[0], { ...fonts[1], sha256: sha256(Buffer.from('other')) }]
  await withServer(zip, async ({ url, root }) => {
    await assert.rejects(fetchFonts({ root, url, fonts: altered }), /does not match/)
    await assert.rejects(stat(join(root, 'app/fonts/Light.woff2')), { code: 'ENOENT' })
  })
})

test('fail when the download fails', async () => {
  await withServer(null, async ({ url, root }) => {
    await assert.rejects(fetchFonts({ root, url, fonts }), /failed after 3 attempts: HTTP 404/)
  })
})

test('record a SHA-256 for every official file', () => {
  assert.equal(FONTS.length, 5)
  for (const font of FONTS) assert.match(font.sha256, /^[0-9a-f]{64}$/)
})

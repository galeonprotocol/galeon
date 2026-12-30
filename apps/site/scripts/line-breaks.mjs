/**
 * Opens every public page in Chrome at phone, tablet and desktop widths and fails when text
 * breaks badly. The rules and their reason are in DESIGN.md, under "Line breaks".
 *
 *   pnpm --filter @galeon/site build && pnpm --filter @galeon/site test:lines
 *
 * To check a server that is already running, pass its address:
 *   pnpm --filter @galeon/site test:lines http://localhost:3000
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { findFaults } from './line-rules.mjs'

const PAGES = ['/', '/about', '/roadmap']
const WIDTHS = [320, 360, 390, 430, 600, 768, 900, 1024, 1140, 1280, 1440, 1920]
const PORT = 3417

/** Runs in the page: the text of each visible block, as the lines Chrome drew. */
function readBlocks() {
  const { document, NodeFilter } = globalThis
  // On phones some rows fold away. Unfold them, so their text is measured too.
  for (const row of document.querySelectorAll('[data-drawer]')) row.removeAttribute('data-drawer')
  const kinds = 'p, li, dt, dd, h1, h2, h3, .ln'
  const blocks = []
  for (const block of document.querySelectorAll(`.site :is(${kinds})`)) {
    if (block.querySelector(kinds) || block.closest('.sr') || !block.checkVisibility()) continue
    const lines = []
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.parentElement.checkVisibility() || node.parentElement.closest('.sr')) continue
      for (const { 0: word, index } of node.data.matchAll(/[^\s\u00a0]+/g)) {
        const range = document.createRange()
        range.setStart(node, index)
        range.setEnd(node, index + word.length)
        const box = range.getBoundingClientRect()
        let line = lines.at(-1)
        if (!line || box.top > line.middle) {
          line = { words: [], left: box.left, right: box.right, middle: 0 }
          lines.push(line)
        }
        line.middle = Math.max(line.middle, (box.top + box.bottom) / 2)
        line.left = Math.min(line.left, box.left)
        line.right = Math.max(line.right, box.right)
        // punctuation right after a bold name belongs to that name
        const glued = index === 0 && node.previousSibling && /^[.,;:?!]/.test(word)
        if (glued && line.words.length) line.words[line.words.length - 1] += word
        else line.words.push(word)
      }
    }
    if (!lines.length) continue
    blocks.push({
      byHand: block.matches('.ln'),
      lines: lines.map((l) => ({ text: l.words.join(' '), width: l.right - l.left })),
    })
  }
  const { scrollWidth } = document.documentElement
  return { blocks, tooWide: scrollWidth > globalThis.innerWidth }
}

/** Every fault on every page and width, as printable text. */
async function check(base) {
  const browser = await chromium.launch({ channel: 'chrome' })
  const found = []
  let count = 0
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' })
    for (const path of PAGES) {
      await page.goto(base + path, { waitUntil: 'load' })
      await page.evaluate(() => globalThis.document.fonts.ready.then(() => true))
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 })
        const { blocks, tooWide } = await page.evaluate(readBlocks)
        count += blocks.length
        if (tooWide) found.push(`${path} at ${width} px: the page scrolls sideways`)
        for (const { lines, byHand } of blocks) {
          for (const fault of findFaults(lines, byHand)) {
            const text = lines.map((line) => line.text).join(' / ')
            found.push(`${path} at ${width} px: ${fault}\n    ${text}`)
          }
        }
      }
    }
  } finally {
    await browser.close()
  }
  if (!count) found.push('no text was found to check')
  return { found, count }
}

/** Serves the built site until the returned function is called. */
async function serve() {
  const next = join(import.meta.dirname, '../node_modules/next/dist/bin/next')
  const server = spawn(process.execPath, [next, 'start', '-p', String(PORT)], {
    cwd: join(import.meta.dirname, '..'),
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const base = `http://localhost:${PORT}`
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) break
    if (
      await fetch(base).then(
        (r) => r.ok,
        () => false
      )
    )
      return { base, stop: () => server.kill() }
    await new Promise((done) => setTimeout(done, 200))
  }
  server.kill()
  throw new Error('The built site did not start. Run the build first.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const given = process.argv[2]
  const { base, stop } = given ? { base: given.replace(/\/$/, ''), stop: () => {} } : await serve()
  const { found, count } = await check(base).finally(stop)
  if (found.length) {
    console.error(`Bad line breaks (${found.length}):\n\n${found.join('\n')}`)
    process.exitCode = 1
  } else {
    console.log(`Line breaks are fine: ${count} blocks of text at ${WIDTHS.length} widths.`)
  }
}

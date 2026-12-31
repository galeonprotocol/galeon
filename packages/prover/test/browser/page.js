// SPDX-License-Identifier: GPL-3.0-or-later
import { createProver } from '@galeon/prover'

globalThis.prove = async ({ options, circuit, input, times }) => {
  const prover = createProver(options)
  const ms = []
  let result
  for (let i = 0; i < times; i++) {
    const start = performance.now()
    result = await prover.prove(circuit, input)
    ms.push(Math.round(performance.now() - start))
  }
  prover.close()
  return { ...result, engine: prover.engine, ms }
}

const FILES = 'galeon-circuit-files'

/** What is stored, as the name and the real hash of each file. */
globalThis.stored = async () => {
  try {
    const cache = await globalThis.caches.open(FILES)
    const names = (await cache.keys()).map((x) => x.url)
    const all = names.sort().map(async (url) => {
      const bytes = await (await cache.match(url)).arrayBuffer()
      const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))
      const hash = [...digest].map((x) => x.toString(16).padStart(2, '0')).join('')
      return { name: url.split('/').at(-1), hash }
    })
    return await Promise.all(all)
  } catch {
    return []
  }
}

/** How many files are stored, without reading them. */
const count = async () => {
  try {
    return (await (await globalThis.caches.open(FILES)).keys()).length
  } catch {
    return 0
  }
}

/** One visit as in the app: the files first, and a proof as soon as they are here. */
globalThis.visit = async ({ options, circuit, input, look = true }) => {
  const prover = createProver(options)
  const start = performance.now()
  await prover.load(circuit)
  const ready = Math.round(performance.now() - start)
  const result = await prover.prove(circuit, input)
  const ms = Math.round(performance.now() - start)
  // Storing goes on in the background. Where it can't, there is nothing to wait for.
  for (let i = 0; i < 20 && (await count()) < 2; i++) {
    await new Promise((done) => setTimeout(done, 50))
  }
  prover.close()
  // Reading the files again takes memory, so a measurement goes without it.
  return {
    ...result,
    engine: prover.engine,
    ready,
    ms,
    stored: look ? await globalThis.stored() : [],
  }
}

/** A page that stays open: it loads the files now, and proves when it is asked to. */
globalThis.load = async ({ options, circuit }) => {
  globalThis.waiting = createProver(options)
  await globalThis.waiting.load(circuit)
}

/** Changes one byte of a stored file. */
globalThis.damage = async (hash) => {
  const cache = await globalThis.caches.open(FILES)
  const { url } = (await cache.keys()).find((x) => x.url.endsWith(hash))
  const bytes = new Uint8Array(await (await cache.match(url)).arrayBuffer())
  bytes[bytes.length - 1] ^= 1
  await cache.put(url, new Response(bytes))
}

/** Goes through the visits that measure.mjs asks for. Each one is a new page. */
if (globalThis.location.pathname === '/measure') {
  const { document, location } = globalThis
  const step = await (await fetch('/next')).json()
  document.body.textContent = step ? `${step.title}…` : 'Done. Look at the computer.'
  if (step) {
    if (step.clear) await globalThis.caches.delete(FILES)
    // Opening a page takes work of its own, which isn't part of the visit.
    await new Promise((done) => setTimeout(done, 1500))
    const made = await globalThis.visit(step)
    await fetch('/result', { method: 'POST', body: JSON.stringify(made) })
    // Another site in between gives the next visit a process of its own, with nothing left in it.
    location.href = `http://127.0.0.1:${location.port}/between`
  }
}
if (globalThis.location.pathname === '/between') {
  const { port } = globalThis.location
  setTimeout(() => (globalThis.location.href = `http://localhost:${port}/measure`), 1000)
}

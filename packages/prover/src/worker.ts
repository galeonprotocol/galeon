// SPDX-License-Identifier: GPL-3.0-or-later
// Browser worker entry. Proving blocks its thread, so it never runs on the page's own.
import { type RustModule, arkworks, snarkjs } from './engines.js'
import type { ProveMessage } from './protocol.js'
import { ProvingSession, type StartEngine } from './session.js'

interface ThreadedModule extends RustModule {
  default(): Promise<unknown>
  initThreadPool(threads: number): Promise<unknown>
}

// A blocked thread never reports back, so starting has a limit of its own.
const START_LIMIT_MS = 20_000
const within = (ms: number, work: Promise<unknown>) =>
  Promise.race([
    work,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ])

const start: StartEngine = async ({ engine, arkworksUrl, threads }) => {
  if (engine === 'snarkjs') return snarkjs
  // The app serves the module as it is: bundlers break its threads.
  const rust = (await import(
    /* @vite-ignore */ /* webpackIgnore: true */ /* turbopackIgnore: true */ arkworksUrl ?? ''
  )) as ThreadedModule
  await within(
    START_LIMIT_MS,
    rust.default().then(() => rust.initThreadPool(threads))
  )
  return arkworks(rust)
}

const session = new ProvingSession(start)
self.onmessage = async ({ data }: MessageEvent<ProveMessage>) => {
  self.postMessage(await session.answer(data, () => self.postMessage({ proving: true })))
}

// SPDX-License-Identifier: GPL-3.0-or-later
import { render } from 'preact'
import { App, type AppState } from './app/app.js'
import { type Manifest, startDemo } from './demo/demo.js'
import { Root } from './ui/screens.js'
import { texts } from './ui/texts.js'
import './ui/styles.css'

/** Hashes and verification keys of the circuits, fixed when the app is built. */
declare const __CIRCUITS__: Manifest

const root = document.getElementById('app')!

async function start(): Promise<void> {
  const { vault, prover, pay } = await startDemo(__CIRCUITS__, '/arkworks/prover.js')
  const draw = (state: AppState) => {
    root.dataset.engine = prover.engine // for the browser test and for checking a phone
    render(<Root app={app} state={state} />, root)
  }
  const app = new App({ vault, prover, pay }, draw)
  root.replaceChildren() // the loading message
  draw(app.state)
  // Nothing is stored, so leaving ends the wallet. The browser asks first.
  addEventListener('beforeunload', (e) => {
    if (app.open) e.preventDefault()
  })
}

start().catch(() => {
  root.textContent = texts.noStart
})

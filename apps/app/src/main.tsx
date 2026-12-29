// SPDX-License-Identifier: GPL-3.0-or-later
import { render } from 'preact'
import { App, type AppState } from './app/app.js'
import { connect } from './chain/connect.js'
import { type Manifest, startDemo } from './demo/demo.js'
import { Root } from './ui/screens.js'
import { texts } from './ui/texts.js'
import './ui/styles.css'

/** Hashes and verification keys of the circuits, fixed when the app is built. */
declare const __CIRCUITS__: Manifest
/** The content of network.json, or `null` for the simulated vault. */
declare const __NETWORK__: unknown

const ARKWORKS = '/arkworks/prover.js'
const CHECK_EVERY_MS = 5000
const root = document.getElementById('app')!

async function start(): Promise<void> {
  const services = __NETWORK__
    ? connect(__NETWORK__, __CIRCUITS__, ARKWORKS)
    : await startDemo(__CIRCUITS__, ARKWORKS)
  const draw = (state: AppState) => {
    root.dataset.engine = services.prover.engine // for the browser test and for checking a phone
    render(<Root app={app} state={state} />, root)
  }
  const app = new App(services, draw)
  root.replaceChildren() // the loading message
  draw(app.state)
  if (!app.simulated) setInterval(() => void app.check(), CHECK_EVERY_MS)
  // Nothing is stored, so leaving ends the wallet. The browser asks first.
  addEventListener('beforeunload', (e) => {
    if (app.open) e.preventDefault()
  })
}

start().catch(() => {
  root.textContent = texts.noStart
})

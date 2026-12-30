// SPDX-License-Identifier: GPL-3.0-or-later
import { render } from 'preact'
import { App, type AppState } from './app/app.js'
import { connect } from './chain/connect.js'
import { type Manifest, startDemo } from './demo/demo.js'
import { cannotStart, Root } from './ui/screens.js'
import { pickLanguage } from './ui/texts/index.js'
import '@fontsource/atkinson-hyperlegible-next/latin-400.css'
import '@fontsource/atkinson-hyperlegible-next/latin-600.css'
import './ui/styles/base.css'
import './ui/styles/withdraw.css'
import './ui/styles/screens.css'
import './ui/styles/wide.css'

/** Hashes and verification keys of the circuits, fixed when the app is built. */
declare const __CIRCUITS__: Manifest
/** The content of network.json, or `null` for the simulated vault. */
declare const __NETWORK__: unknown

const ARKWORKS = '/arkworks/prover.js'
const CHECK_EVERY_MS = 5000
const root = document.getElementById('app')!
const language = pickLanguage(navigator.languages)

let app: App | undefined
const askFirst = (e: BeforeUnloadEvent) => {
  if (app?.open) e.preventDefault()
}
/** The person already said yes on the screen, so the browser doesn't ask again. */
const leave = () => {
  removeEventListener('beforeunload', askFirst)
  location.reload()
}

async function start(): Promise<void> {
  const services = __NETWORK__
    ? connect(__NETWORK__, __CIRCUITS__, ARKWORKS)
    : await startDemo(__CIRCUITS__, ARKWORKS)
  const draw = (state: AppState) => {
    root.dataset.engine = services.prover.engine // for the browser test and for checking a phone
    if (app) render(<Root {...{ app, state, language, leave }} />, root)
  }
  const opened = new App(services, draw)
  app = opened
  root.replaceChildren() // the loading message
  draw(opened.state)
  if (!opened.simulated) setInterval(() => void opened.check(), CHECK_EVERY_MS)
  // Nothing is stored, so leaving ends the wallet. The browser asks first.
  addEventListener('beforeunload', askFirst)
}

start().catch(() => {
  root.textContent = cannotStart(language)
})

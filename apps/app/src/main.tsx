// SPDX-License-Identifier: GPL-3.0-or-later
import type { CircuitFiles } from '@galeon/prover'
import { render } from 'preact'
import { App, type AppState } from './app/app.js'
import { connect } from './chain/connect.js'
import { deployed, deployment } from './chain/deployment.js'
import { Rpc, httpTransport } from './chain/rpc.js'
import { cannotStart, Root } from './ui/screens.js'
import { pickLanguage } from './ui/texts/index.js'
import { publicReads } from './wallet/public-reads.js'
import '@fontsource/atkinson-hyperlegible-next/latin-400.css'
import '@fontsource/atkinson-hyperlegible-next/latin-600.css'
import './ui/styles/base.css'
import './ui/styles/withdraw.css'
import './ui/styles/screens.css'
import './ui/styles/words.css'
import './ui/styles/wide.css'
import './ui/styles/receive.css'
import './ui/styles/activity.css'

/** Addresses and hashes of the files the proofs need, fixed when the app is built. */
declare const __CIRCUIT_FILES__: Record<'transact_1x1' | 'ragequit', CircuitFiles>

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
  // Some browsers have no cryptography, or only on secure pages. Better said now than after a tap.
  if (!globalThis.crypto?.subtle) throw new Error('no Web Crypto')
  const services = connect(deployment, __CIRCUIT_FILES__, ARKWORKS)
  const draw = (state: AppState) => {
    root.dataset.engine = services.prover.engine // for the browser test and for checking a phone
    if (app) render(<Root {...{ app, state, language, leave }} />, root)
  }
  const { network } = deployed(deployment)
  const rpc = new Rpc(httpTransport(network.rpcUrl), network.logRange)
  const reads = publicReads(rpc, network.identity.token)
  const opened = new App({ ...services, reads }, draw)
  app = opened
  root.replaceChildren() // the loading message
  draw(opened.state)
  setInterval(() => void opened.check(), CHECK_EVERY_MS)
  // Nothing is stored, so a page closed by mistake costs writing the 12 words again. The browser
  // asks first.
  addEventListener('beforeunload', askFirst)
}

start().catch(() => {
  root.textContent = cannotStart(language)
})

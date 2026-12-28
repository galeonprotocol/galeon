// SPDX-License-Identifier: GPL-3.0-or-later
// The screens. They draw the app's state and pass on what the person does.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { App, AppState, Screen } from '../app/app.js'
import { parseAddress } from '../app/format.js'
import { type Ui, UiContext, useUi } from './context.js'
import { Home } from './home.js'
import { Page } from './page.js'
import { AddressRow, Alert, Amount, Button, Row, Text } from './parts.js'
import { type Language, LANGUAGES, plain } from './texts/index.js'
import { type Draft, newDraft, Withdraw } from './withdraw.js'

interface Props<Name extends Screen['name']> {
  readonly app: App
  readonly state: AppState
  readonly screen: Extract<Screen, { name: Name }>
}

function Start({ app, screen }: Props<'start'>) {
  const t = useUi().texts.start
  return (
    <Page
      {...{ app, look: 'start', topic: 'start', title: t.title, canExit: false }}
      actions={<Button onClick={() => app.create()} text={t.create} />}
    >
      <Text text={t.body} />
      <Alert problem={screen.problem} />
    </Page>
  )
}

const TICK_MS = 250
const SLOW_AFTER = 13

/**
 * Nobody can say how far a proof is. The ink follows the usual time, slows down near the end and
 * never fills up on its own.
 */
const inkAfter = (seconds: number) => 0.95 * (1 - Math.exp(-seconds / 5))

function Wait({ app, screen: { task } }: Props<'wait'>) {
  const { texts } = useUi()
  const t = texts.wait
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setSeconds((Date.now() - start) / 1000), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const step = task === 'create' ? task : task.step
  const usual = task === 'create' ? t.seconds : t.usual
  return (
    <Page
      {...{ app, look: 'wait', topic: 'wait', title: t[step], canExit: false }}
      filled={inkAfter(seconds)}
    >
      <progress class="unseen" aria-label={plain(t[step])} />
      <div role="status">
        {task !== 'create' && task.parts > 1 && (
          <Text strong text={t.part(task.part, task.parts)} />
        )}
        {step === 'prepare again' && <Text text={t.again} />}
        <Text text={seconds < SLOW_AFTER ? usual : t.slow} />
      </div>
    </Page>
  )
}

function Stopped({ app, screen: { problem, sent, amount } }: Props<'stopped'>) {
  const { texts, money } = useUi()
  const t = texts.stopped
  const unknown = problem === 'unknown'
  const actions = (
    <>
      <Button onClick={() => app.retry()} text={unknown ? t.check : t.retry} />
      {!unknown && <Button quiet onClick={() => app.home()} text={texts.back} />}
    </>
  )
  return (
    <Page
      {...{ app, look: 'result', topic: 'wait', actions, canExit: !unknown }}
      title={unknown ? t.unknownTitle : t.title}
      filled={unknown || sent > 0n ? 0.85 : 0.3}
    >
      <Alert problem={problem} />
      {sent > 0n && <Text strong text={t.partSent(money(sent), money(amount))} />}
      {sent > 0n && problem !== 'spent' && <Text text={unknown ? t.restUnknown : t.restKept} />}
      {sent === 0n && !unknown && problem !== 'spent' && <Text text={t.nothingSent} />}
    </Page>
  )
}

function Done({ app, state, screen }: Props<'done'>) {
  const { texts, money } = useUi()
  const t = texts.done
  return (
    <Page
      {...{ app, look: 'result', topic: 'withdraw', title: t.title, filled: 1 }}
      actions={<Button onClick={() => app.home()} text={t.close} />}
    >
      <Amount value={screen.amount} />
      <div class="panel">
        <AddressRow name={t.to} address={screen.destination} />
        {/* Until the balance is read again, nobody knows what is left. */}
        {!state.outdated && (
          <Row name={texts.withdraw.left} value={texts.usdc(money(state.wallet.balance))} />
        )}
      </div>
    </Page>
  )
}

/** The keyboard shrinks the page, and the field that opened it has to stay in sight. */
function keepFieldInView() {
  const field = document.activeElement
  if (field?.matches('.field input, .field textarea')) field.scrollIntoView({ block: 'nearest' })
}

interface RootProps {
  readonly app: App
  readonly state: AppState
  readonly language: Language
  readonly leave: () => void
}

export function Root({ app, state, leave, ...first }: RootProps) {
  const { screen } = state
  const [language, setLanguage] = useState(first.language)
  // Kept here so that a refused form comes back as it was. Home starts a new one.
  const [draft, setDraft] = useState<Draft>(newDraft)
  useEffect(() => {
    if (screen.name === 'home') setDraft(newDraft())
  }, [screen.name])
  const used = useRef(new Set<bigint>())
  useEffect(() => {
    const sent = screen.name === 'stopped' && (screen.sent > 0n || screen.problem === 'unknown')
    const destination = parseAddress(draft.destination)
    if ((sent || screen.name === 'done') && destination) used.current.add(destination)
  }, [screen])
  useEffect(() => {
    document.documentElement.lang = language
  }, [language])
  // The browser's own bar continues the sky.
  useEffect(() => {
    const bar = document.querySelector<HTMLMetaElement>('meta[name=theme-color]')
    if (bar) bar.content = screen.name === 'home' ? '#0e1a26' : '#f1f5f5'
  }, [screen.name])
  useEffect(() => {
    addEventListener('resize', keepFieldInView)
    return () => removeEventListener('resize', keepFieldInView)
  }, [])
  const ui: Ui = useMemo(() => ({ language, setLanguage, leave }), [language, leave])
  return (
    <UiContext.Provider value={ui}>
      {/* One sky for every screen. Money is kept at night, where nobody sees it, and a withdrawal
          comes out into the day, where it can be seen. */}
      <div class={screen.name === 'home' ? 'sky night' : 'sky'} />
      {screen.name === 'start' && <Start {...{ app, state, screen }} />}
      {screen.name === 'home' && <Home {...{ app, state, screen }} />}
      {screen.name === 'withdraw' && (
        <Withdraw {...{ app, state, screen, draft, setDraft, used: used.current }} />
      )}
      {screen.name === 'wait' && <Wait {...{ app, state, screen }} />}
      {screen.name === 'stopped' && <Stopped {...{ app, state, screen }} />}
      {screen.name === 'done' && <Done {...{ app, state, screen }} />}
    </UiContext.Provider>
  )
}

export const cannotStart = (language: Language): string => LANGUAGES[language].noStart

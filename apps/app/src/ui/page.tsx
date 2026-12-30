// SPDX-License-Identifier: GPL-3.0-or-later
// The frame every screen shares: the notice, the engraving, the actions and the tools.
import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { App } from '../app/app.js'
import { useUi } from './context.js'
import { Engraving } from './engraving.js'
import { Icon } from './icons.js'
import { Button, Text } from './parts.js'
import { Phrases } from './phrases.js'
import { plain, type Texts } from './texts/index.js'

interface SheetProps {
  readonly title: string
  readonly body: string
  /** The main button closes the sheet. */
  readonly main: string
  readonly closed: () => void
  /** Above the main button. */
  readonly more?: ComponentChildren
  /** Below it. */
  readonly children?: ComponentChildren
}

function Sheet({ title, body, main, closed, more, children }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    heading.current?.focus()
  }, [])
  return (
    <dialog ref={dialog} aria-labelledby="sheet-title" onClose={closed}>
      <h2 ref={heading} id="sheet-title" tabIndex={-1}>
        <Phrases text={title} />
      </h2>
      <Text text={body} />
      {more}
      {/* Closing it this way gives the focus back to the button that opened it. */}
      <Button onClick={() => dialog.current?.close()} text={main} />
      {children}
    </dialog>
  )
}

export type Topic = Exclude<
  keyof Texts['help'],
  'title' | 'close' | 'questions' | 'site' | 'newTab'
>
const SITE = 'https://www.galeonprotocol.org'

/** What this screen needs first, then short answers that open on demand. */
function Help({ topic, closed }: { topic: Topic; closed: () => void }) {
  const { title, close, questions, site, newTab, ...topics } = useUi().texts.help
  const more = (
    <div class="questions">
      {questions.map(({ question, answer }) => (
        <details key={question} name="question">
          <summary>
            <Phrases text={question} />
          </summary>
          <Text text={answer} />
        </details>
      ))}
      {/* In its own tab, because leaving this page deletes the wallet. */}
      <a
        href={SITE}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${plain(site)}, ${newTab}`}
      >
        <Phrases text={site} />
        <Icon name="outside" />
      </a>
    </div>
  )
  return <Sheet {...{ title, body: topics[topic], main: close, closed, more }} />
}

function Exit({ closed }: { closed: () => void }) {
  const { texts, leave } = useUi()
  const { title, body, stay } = texts.exit
  return (
    <Sheet {...{ title, body, main: stay, closed }}>
      <Button quiet onClick={leave} text={texts.exit.leave} />
    </Sheet>
  )
}

interface DockProps {
  readonly topic: Topic
  readonly back?: () => void
  readonly canExit: boolean
}

function Dock({ topic, back, canExit }: DockProps) {
  const { texts, language, setLanguage } = useUi()
  const [open, setOpen] = useState<'help' | 'exit'>()
  const closed = () => setOpen(undefined)
  const other = language === 'es' ? 'en' : 'es'
  return (
    <>
      <nav class="dock" aria-label={texts.dock.label}>
        {back && (
          <button type="button" class="back" onClick={back}>
            <Icon name="back" />
            {texts.dock.back}
          </button>
        )}
        <button type="button" onClick={() => setOpen('help')}>
          <Icon name="help" />
          {texts.dock.help}
        </button>
        <button type="button" lang={other} onClick={() => setLanguage(other)}>
          <Icon name="language" />
          {texts.dock.otherLanguage}
        </button>
        {canExit && (
          <button type="button" onClick={() => setOpen('exit')}>
            <Icon name="exit" />
            {texts.dock.exit}
          </button>
        )}
      </nav>
      {open === 'help' && <Help topic={topic} closed={closed} />}
      {open === 'exit' && <Exit closed={closed} />}
    </>
  )
}

export type Step = 'amount' | 'destination' | 'review'

export interface PageProps {
  readonly app: App
  /** `wait` puts everything in the middle, and `task` leaves the engraving in the background. */
  readonly look: 'start' | 'home' | 'task' | 'wait' | 'result'
  readonly title: string
  /** The title is only for screen readers, because the screen speaks for itself. */
  readonly quietTitle?: boolean
  readonly topic: Topic
  /** How far into the day the sky is. */
  readonly step?: Step
  /** The share of the engraving that is solid ink. */
  readonly filled?: number
  readonly back?: () => void
  /** Off while something runs or an answer is missing. */
  readonly canExit?: boolean
  readonly actions?: ComponentChildren
  readonly children?: ComponentChildren
}

export function Page({ app, look, title, topic, step, filled, ...rest }: PageProps) {
  const { texts, language } = useUi()
  const heading = useRef<HTMLHeadingElement>(null)
  const spoken = useRef(language)
  // A screen reader starts each screen at its title. Changing the language isn't a new screen.
  useEffect(() => {
    if (spoken.current === language) heading.current?.focus({ preventScroll: true })
    spoken.current = language
  }, [title, language])
  return (
    <div class={`page ${look}`} data-step={step}>
      <p class="notice" id="notice">
        <Phrases text={app.simulated ? texts.simulated : texts.testNetwork} />
      </p>
      <div class="body">
        <main>
          <Engraving filled={filled} />
          <h1
            ref={heading}
            tabIndex={-1}
            class={rest.quietTitle ? 'unseen' : undefined}
            // The first thing a screen reader says is also that the money isn't real.
            aria-describedby={look === 'start' ? 'notice' : undefined}
          >
            <Phrases text={title} />
          </h1>
          {rest.children}
        </main>
        {rest.actions && <div class="actions">{rest.actions}</div>}
      </div>
      <Dock topic={topic} back={rest.back} canExit={rest.canExit ?? true} />
    </div>
  )
}

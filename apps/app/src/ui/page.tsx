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
import type { Texts } from './texts/index.js'

interface SheetProps {
  readonly title: string
  readonly body: string
  /** The main button closes the sheet. */
  readonly main: string
  readonly closed: () => void
  readonly children: ComponentChildren
}

function Sheet({ title, body, main, closed, children }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog ref={dialog} aria-labelledby="sheet-title" onClose={closed}>
      <h2 id="sheet-title">
        <Phrases text={title} />
      </h2>
      <Text text={body} />
      {/* Closing it this way gives the focus back to the button that opened it. */}
      <Button onClick={() => dialog.current?.close()} text={main} />
      {children}
    </dialog>
  )
}

export type Topic = Exclude<keyof Texts['help'], 'title' | 'close'>

function Help({ topic, closed }: { topic: Topic; closed: () => void }) {
  const { texts, language, setLanguage } = useUi()
  const { title, close } = texts.help
  return (
    <Sheet {...{ title, body: texts.help[topic], main: close, closed }}>
      <Button
        quiet
        onClick={() => setLanguage(language === 'es' ? 'en' : 'es')}
        text={texts.dock.otherLanguage}
      />
    </Sheet>
  )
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
        {topic === 'start' && (
          <button type="button" onClick={() => setLanguage(language === 'es' ? 'en' : 'es')}>
            <Icon name="language" />
            {texts.dock.otherLanguage}
          </button>
        )}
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

const STEPS = ['amount', 'destination', 'review'] as const
export type Step = (typeof STEPS)[number]

function Steps({ current }: { current: Step }) {
  const { texts } = useUi()
  return (
    <ol class="steps" aria-label={texts.withdraw.steps}>
      {STEPS.map((step) => (
        <li key={step} aria-current={step === current ? 'step' : undefined}>
          {texts.withdraw.step[step]}
        </li>
      ))}
    </ol>
  )
}

export interface PageProps {
  readonly app: App
  /** `wait` puts everything in the middle, and `task` leaves the engraving in the background. */
  readonly look: 'start' | 'home' | 'task' | 'wait' | 'result'
  readonly title: string
  /** The title is only for screen readers, because the screen speaks for itself. */
  readonly quietTitle?: boolean
  readonly topic: Topic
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
  const { texts } = useUi()
  const heading = useRef<HTMLHeadingElement>(null)
  // A screen reader starts each screen at its title.
  useEffect(() => heading.current?.focus(), [title])
  return (
    <div class={`page ${look}`}>
      <p class="notice">
        <Phrases text={app.simulated ? texts.simulated : texts.testNetwork} />
      </p>
      <div class="body">
        {step && <Steps current={step} />}
        <main>
          <Engraving filled={filled} />
          <h1 ref={heading} tabIndex={-1} class={rest.quietTitle ? 'unseen' : undefined}>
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

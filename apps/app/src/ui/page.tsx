// SPDX-License-Identifier: GPL-3.0-or-later
// The frame every screen shares: the notice, the engraving, the actions and the tools.
import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { App } from '../app/app.js'
import { useUi } from './context.js'
import { Engraving } from './engraving.js'
import { Icon } from './icons.js'
import { Button } from './parts.js'
import { Phrases } from './phrases.js'
import type { Texts } from './texts/index.js'

interface SheetProps {
  readonly title: string
  readonly close: () => void
  readonly children: ComponentChildren
}

function Sheet({ title, close, children }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog ref={dialog} aria-labelledby="sheet-title" onClose={close}>
      <h2 id="sheet-title">
        <Phrases text={title} />
      </h2>
      {children}
    </dialog>
  )
}

export type Topic = Exclude<keyof Texts['help'], 'title' | 'close'>

function Help({ topic, close }: { topic: Topic; close: () => void }) {
  const { texts, language, setLanguage } = useUi()
  return (
    <Sheet title={texts.help.title} close={close}>
      <p>
        <Phrases text={texts.help[topic]} />
      </p>
      <Button onClick={close} text={texts.help.close} />
      <Button
        quiet
        onClick={() => setLanguage(language === 'es' ? 'en' : 'es')}
        text={texts.dock.otherLanguage}
      />
    </Sheet>
  )
}

function Exit({ close }: { close: () => void }) {
  const { texts, leave } = useUi()
  return (
    <Sheet title={texts.exit.title} close={close}>
      <p>
        <Phrases text={texts.exit.body} />
      </p>
      <Button onClick={close} text={texts.exit.stay} />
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
  const close = () => setOpen(undefined)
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
      {open === 'help' && <Help topic={topic} close={close} />}
      {open === 'exit' && <Exit close={close} />}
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
  /** Something small next to the title. */
  readonly beside?: ComponentChildren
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
          <header>
            <h1 ref={heading} tabIndex={-1}>
              <Phrases text={title} />
            </h1>
            {rest.beside}
          </header>
          {rest.children}
        </main>
        {rest.actions && <div class="actions">{rest.actions}</div>}
      </div>
      <Dock topic={topic} back={rest.back} canExit={rest.canExit ?? true} />
    </div>
  )
}

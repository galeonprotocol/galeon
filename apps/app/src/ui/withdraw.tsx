// SPDX-License-Identifier: GPL-3.0-or-later
// The form to send money, one question per screen. Each screen repeats what is already decided, so
// there is no step indicator. It checks what it can on the way, and the app decides.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { App, AppState, Offer, Preview, Screen } from '../app/app.js'
import { formatAmount, parseAddress, parseAmount } from '../app/format.js'
import type { Problem } from '../app/problem.js'
import { useUi } from './context.js'
import { Icon } from './icons.js'
import { Page, type Step } from './page.js'
import { about, Alert, Button, Message, Option, Text } from './parts.js'
import { Phrases } from './phrases.js'
import { PublicCard } from './public-card.js'
import { localAmount } from './texts/index.js'

export interface Draft {
  readonly all: boolean
  /** What the person typed, for a part. */
  readonly typed: string
  readonly small: boolean
  readonly destination: string
  /** The amount and the address the person kept after a warning, so each one is warned of once. */
  readonly keptAmount?: bigint
  readonly keptAddress?: bigint
}
export const newDraft = (): Draft => ({
  all: true,
  typed: '',
  small: false,
  destination: '',
})

type WithdrawScreen = Extract<Screen, { name: 'withdraw' }>
interface Props {
  readonly app: App
  readonly state: AppState
  readonly screen: WithdrawScreen
  readonly draft: Draft
  readonly setDraft: (draft: Draft) => void
}
interface StepProps extends Props {
  readonly problem: Problem | undefined
  /** Grows with every answer, so that the same problem scrolls into view again. */
  readonly tries: number
  readonly change: (part: Partial<Draft>) => void
  readonly go: (step: Step, problem?: Problem) => void
}

/** As in wide.css, where the buttons are side by side. */
const isWide = () => matchMedia('(min-width: 860px)').matches
/** The keyboard's own button goes on, like the one on the screen. */
const onEnter = (next: () => void) => ({
  enterkeyhint: 'next' as const,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.repeat || e.isComposing) return
    e.preventDefault()
    next()
  },
})

/** As --settle in screens.css. */
const SETTLE_MS = 500

/** A warning that takes a second decision. A second tap meant for the button before it is ignored. */
function useWarning() {
  const [shown, setShown] = useState(false)
  const since = useRef(0)
  return {
    shown,
    show() {
      since.current = performance.now()
      setShown(true)
    },
    hide: () => setShown(false),
    settled: () => performance.now() - since.current > SETTLE_MS,
  }
}

interface ChoiceProps {
  readonly warned: boolean
  readonly next: () => void
  readonly nextText: string
  readonly safe: () => void
  readonly safeText: string
  readonly keep: () => void
  readonly keepText: string
}

/** The way on, or, after a warning, the safer choice in its place and the other one beside it. */
function Choice({ warned, next, nextText, safe, safeText, keep, keepText }: ChoiceProps) {
  const other = <Button quiet onClick={keep} text={keepText} />
  // The main one is the same button with another text, so that it keeps the focus, and a second tap
  // does no harm.
  return (
    <>
      {warned && !isWide() && other}
      <Button onClick={warned ? safe : next} text={warned ? safeText : nextText} />
      {warned && isWide() && other}
    </>
  )
}

const formOf = ({ all, typed, small, destination }: Draft) => ({
  ...{ amount: all ? 'all' : typed, small, destination },
})

const mostOf = ({ all, small }: Offer, draft: Draft) => (draft.small ? all + small : all)
/** What the draft sends, or `undefined` while the amount can't be read. */
const sends = (offer: Offer, draft: Draft) =>
  draft.all ? mostOf(offer, draft) : parseAmount(draft.typed)

/** Why an amount can't go on to the next step. */
function refusal({ screen, state: { wallet }, draft }: Props): Problem | undefined {
  const amount = sends(screen, draft)
  if (amount === undefined || (!draft.all && amount === 0n)) return 'amount'
  if (amount > wallet.balance) return 'balance'
  // More can be approved while the form is open, so the wallet of this moment counts. The app
  // decides about money that is still in review, and about small payments this form can't offer.
  const rest = wallet.available - wallet.small
  if (screen.small > 0n && wallet.small > 0n && !draft.small) {
    if (rest === 0n) return 'only small'
    if (amount > rest && amount <= wallet.available) return 'needs small'
  }
  return amount === 0n ? 'waiting' : undefined
}

/** Goes through the whole history, so only when something it depends on changes. */
function usePreview({ app, state, draft }: Props): Preview {
  const { all, typed, small } = draft
  return useMemo(() => app.preview(formOf(draft)), [all, typed, small, state.wallet])
}

/** What ties this amount to a payment, each reason once, and what would help. */
function useAmountWarning({ clues, round }: Preview): string {
  const { texts, money } = useUi()
  const t = texts.privacy
  const whole = clues.includes('same') && clues.includes('everything')
  const reasons = whole ? [t.whole] : clues.map((clue) => t[clue])
  return [...reasons, t.clue, round ? t.round(money(round)) : t.other].join(' ')
}

function AmountStep(props: StepProps) {
  const { app, state, screen, draft, problem, tries, change, go } = props
  const { texts, money, language } = useUi()
  const t = texts.withdraw
  const most = mostOf(screen, draft)
  const { all } = draft
  const amount = sends(screen, draft)
  const warning = useWarning()
  const preview = usePreview(props)
  // If the balance changes meanwhile, the reason can go away.
  const warned = warning.shown && preview.clues.length > 0
  const { round } = preview
  const warningText = useAmountWarning(preview)
  const edit = (part: Partial<Draft>) => {
    warning.hide()
    change(part)
  }
  const next = () => {
    const refused = refusal(props)
    if (refused) return go('amount', refused)
    if (!preview.clues.length || draft.keptAmount === amount) return go('destination')
    warning.show()
  }
  const keep = () => {
    change({ keptAmount: amount })
    go('destination')
  }
  const safer = () => {
    if (!warning.settled()) return
    edit({ all: false, typed: round ? localAmount(language, formatAmount(round)) : '' })
  }
  const actions = (
    <Choice
      {...{ warned, next, keep, safe: safer, keepText: texts.privacy.keep }}
      nextText={amount ? t.nextWith(money(amount)) : t.next}
      safeText={round ? texts.privacy.useRound(money(round)) : texts.privacy.change}
    />
  )
  return (
    <Page
      {...{ look: 'task', topic: 'withdraw', step: 'amount', title: t.title }}
      back={() => app.home()}
      actions={actions}
    >
      <div class="options" role="radiogroup" aria-label={t.amountName}>
        <Option
          {...{ group: 'amount', title: t.allName, label: t.all(money(most)), checked: all }}
          value={texts.usdc(money(most))}
          choose={() => edit({ all: true })}
        />
        <Option
          {...{ group: 'amount', title: t.part, hint: t.partHint, checked: !all }}
          choose={() => edit({ all: false })}
        />
      </div>
      {!all && (
        <label class="field number">
          <input
            name="typed-amount"
            inputMode="decimal"
            autocomplete="off"
            aria-label={t.amount}
            {...about(problem)}
            placeholder="0"
            value={draft.typed}
            {...onEnter(next)}
            onInput={(e) => edit({ typed: e.currentTarget.value })}
          />
          <small>USDC</small>
        </label>
      )}
      {!all && !!amount && amount <= most && (
        <p role="status">{`${t.left} ${texts.usdc(money(state.wallet.balance - amount))}`}</p>
      )}
      {screen.small > 0n && (
        <label class="extra">
          <input
            type="checkbox"
            checked={draft.small}
            onChange={(e) => edit({ small: e.currentTarget.checked })}
          />
          {t.small(money(screen.small), money(app.smallPayment))}
        </label>
      )}
      <Alert {...{ problem, tries }} />
      <Message role="status" text={warned ? warningText : undefined} />
    </Page>
  )
}

function DestinationStep({ app, screen, draft, problem, tries, change, go }: StepProps) {
  const { texts, money } = useUi()
  const t = texts.withdraw
  const title = t.destination(money(sends(screen, draft) ?? 0n))
  const warning = useWarning()
  const type = (destination: string) => {
    warning.hide()
    change({ destination })
  }
  const next = () => {
    const destination = parseAddress(draft.destination)
    const wrong = app.destinationProblem(draft.destination)
    if (!destination || wrong) return go('destination', wrong ?? 'address')
    if (draft.keptAddress === destination || !app.sentTo(destination)) return go('review')
    warning.show()
  }
  const keep = () => {
    change({ keptAddress: parseAddress(draft.destination) })
    go('review')
  }
  const actions = (
    <Choice
      {...{ warned: warning.shown, next, nextText: t.next, keep, keepText: t.repeat }}
      safe={() => warning.settled() && type('')}
      safeText={t.change}
    />
  )
  return (
    <Page
      {...{ look: 'task', topic: 'withdraw', step: 'destination', title }}
      back={() => go('amount')}
      actions={actions}
    >
      <Text text={t.destinationHint} />
      <div class="field">
        <textarea
          name="typed-address"
          rows={2}
          autocomplete="off"
          autocapitalize="none"
          spellcheck={false}
          aria-label={t.destinationName}
          {...about(problem)}
          placeholder={t.placeholder}
          value={draft.destination}
          {...onEnter(next)}
          onInput={(e) => type(e.currentTarget.value.replace(/\s/g, ''))}
        />
      </div>
      <Alert {...{ problem, tries }} />
      <Message role="status" text={warning.shown ? t.used : undefined} />
      <details class="where">
        <summary>
          <Icon name="help" />
          <Phrases text={t.where} />
        </summary>
        <Text text={t.whereAnswer} />
      </details>
    </Page>
  )
}

function ReviewStep(props: StepProps) {
  const { app, screen, draft, problem, tries, go } = props
  const { texts, money } = useUi()
  const t = texts.withdraw
  const amount = sends(screen, draft) ?? 0n
  const form = formOf(draft)
  const { transfers, others } = usePreview(props)
  const action = <Button onClick={() => void app.withdraw(form)} text={t.submit(money(amount))} />
  return (
    <Page
      {...{ look: 'task', topic: 'withdraw', step: 'review', title: t.review }}
      back={() => go('destination')}
      actions={action}
    >
      <PublicCard
        {...{ from: texts.privacy.origin, fromSeen: others === 0 ? 'deducible' : 'hidden', amount }}
        to={parseAddress(draft.destination) ?? 0n}
      >
        {others !== undefined && <Text strong text={texts.privacy.others(others)} />}
        <Text text={texts.privacy.notYet} />
      </PublicCard>
      {transfers > 1 && <Text text={t.transfers(transfers)} />}
      <Text text={t.final} />
      <Alert {...{ problem, tries }} />
    </Page>
  )
}

const ABOUT_THE_AMOUNT: readonly Problem[] = [
  'amount',
  'amount changed',
  'only small',
  'needs small',
  'balance',
  'waiting',
  'returning',
]
const ABOUT_THE_ADDRESS: readonly Problem[] = [
  'address',
  'own address',
  'vault address',
  'account address',
]
/** Where the person can fix what the app refused. */
function stepOf(problem: Problem | undefined): Step {
  if (!problem || ABOUT_THE_AMOUNT.includes(problem)) return 'amount'
  return ABOUT_THE_ADDRESS.includes(problem) ? 'destination' : 'review'
}

export function Withdraw(props: Props) {
  const { screen, draft, setDraft } = props
  const [at, setAt] = useState({ step: stepOf(screen.problem), problem: screen.problem, tries: 0 })
  const go = (step: Step, problem?: Problem) =>
    setAt(({ tries }) => ({ step, problem, tries: tries + 1 }))
  // The first one is already in the state. Setting it again would make a screen reader repeat it.
  const last = useRef(screen)
  useEffect(() => {
    if (last.current === screen) return
    last.current = screen
    if (screen.problem) go(stepOf(screen.problem), screen.problem)
  }, [screen])
  const change = (part: Partial<Draft>) => {
    setDraft({ ...draft, ...part })
    setAt((now) => ({ ...now, problem: undefined }))
  }
  const all = { ...props, problem: at.problem, tries: at.tries, go, change }
  if (at.step === 'amount') return <AmountStep {...all} />
  return at.step === 'destination' ? <DestinationStep {...all} /> : <ReviewStep {...all} />
}

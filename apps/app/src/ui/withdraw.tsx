// SPDX-License-Identifier: GPL-3.0-or-later
// The withdrawal form, one question per screen. Each screen repeats what is already decided, so
// there is no step indicator. It checks what it can on the way, and the app decides.
import { useEffect, useRef, useState } from 'preact/hooks'
import type { App, AppState, Offer, Screen } from '../app/app.js'
import { formatAddress, parseAddress, parseAmount, testAddress } from '../app/format.js'
import type { Problem } from '../app/problem.js'
import { useUi } from './context.js'
import { Page, type Step } from './page.js'
import {
  about,
  Alert,
  Amount,
  Button,
  Message,
  Option,
  Row,
  Text,
  WholeAddressRow,
} from './parts.js'

export interface Draft {
  readonly all: boolean
  /** What the person typed, for a part. */
  readonly typed: string
  readonly small: boolean
  readonly destination: string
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
  /** Where this wallet already sent money. */
  readonly used: ReadonlySet<bigint>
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

function AmountStep(props: StepProps) {
  const { app, state, screen, draft, problem, tries, change, go } = props
  const { texts, money } = useUi()
  const t = texts.withdraw
  const most = mostOf(screen, draft)
  const { all } = draft
  const amount = sends(screen, draft)
  const next = () => {
    const refused = refusal(props)
    go(refused ? 'amount' : 'destination', refused)
  }
  const action = <Button onClick={next} text={amount ? t.nextWith(money(amount)) : t.next} />
  return (
    <Page
      {...{ look: 'task', topic: 'withdraw', step: 'amount', title: t.title }}
      back={() => app.home()}
      actions={action}
    >
      <div class="options" role="radiogroup" aria-label={t.amountName}>
        <Option
          {...{ group: 'amount', title: t.allName, label: t.all(money(most)), checked: all }}
          value={texts.usdc(money(most))}
          choose={() => change({ all: true })}
        />
        <Option
          {...{ group: 'amount', title: t.part, hint: t.partHint, checked: !all }}
          choose={() => change({ all: false })}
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
            onInput={(e) => change({ typed: e.currentTarget.value })}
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
            onChange={(e) => change({ small: e.currentTarget.checked })}
          />
          {t.small(money(screen.small), money(app.smallPayment))}
        </label>
      )}
      <Alert {...{ problem, tries }} />
    </Page>
  )
}

function DestinationStep({ app, screen, draft, used, problem, tries, change, go }: StepProps) {
  const { texts, money } = useUi()
  const t = texts.withdraw
  const title = t.destination(money(sends(screen, draft) ?? 0n))
  const [repeats, setRepeats] = useState(false)
  const [made, setMade] = useState(false)
  const warnedAt = useRef(0)
  const type = (destination: string, invented = false) => {
    setRepeats(false)
    setMade(invented)
    change({ destination })
  }
  const next = () => {
    const destination = parseAddress(draft.destination)
    const wrong = app.destinationProblem(draft.destination)
    if (!destination || wrong) return go('destination', wrong ?? 'address')
    if (!used.has(destination)) return go('review')
    warnedAt.current = performance.now()
    setRepeats(true)
  }
  // A second tap meant for the button before it must not erase the address.
  const another = () => {
    if (performance.now() - warnedAt.current > SETTLE_MS) type('')
  }
  // The safe choice takes the place of the button before it, so that a second tap does no harm.
  const repeat = <Button quiet onClick={() => go('review')} text={t.repeat} />
  // It is the same button with another text, so that it keeps the focus.
  const actions = (
    <>
      {repeats && !isWide() && repeat}
      <Button onClick={repeats ? another : next} text={repeats ? t.change : t.next} />
      {repeats && isWide() && repeat}
    </>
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
        <button type="button" class="link" onClick={() => type(formatAddress(testAddress()), true)}>
          {t.made}
        </button>
      </div>
      <p class="unseen" role="status">
        {made && t.filled}
      </p>
      <Alert {...{ problem, tries }} />
      <Message role="status" text={repeats ? t.used : undefined} />
    </Page>
  )
}

function ReviewStep({ app, state, screen, draft, problem, tries, go }: StepProps) {
  const { texts, money } = useUi()
  const t = texts.withdraw
  const amount = sends(screen, draft) ?? 0n
  const { all, typed, small, destination } = draft
  const form = { amount: all ? 'all' : typed, small, destination }
  const send = () => void app.withdraw(form)
  const transfers = app.transfers(form)
  const action = <Button onClick={send} text={t.submit(money(amount))} />
  return (
    <Page
      {...{ look: 'task', topic: 'withdraw', step: 'review', title: t.review }}
      back={() => go('destination')}
      actions={action}
    >
      <Amount value={amount} />
      <div class="panel">
        <WholeAddressRow name={t.to} address={parseAddress(draft.destination) ?? 0n} />
        <Row name={t.left} value={texts.usdc(money(state.wallet.balance - amount))} />
      </div>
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
const ABOUT_THE_ADDRESS: readonly Problem[] = ['address', 'own address', 'vault address']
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
    setAt({ ...at, problem: undefined })
  }
  const all = { ...props, problem: at.problem, tries: at.tries, go, change }
  if (at.step === 'amount') return <AmountStep {...all} />
  return at.step === 'destination' ? <DestinationStep {...all} /> : <ReviewStep {...all} />
}

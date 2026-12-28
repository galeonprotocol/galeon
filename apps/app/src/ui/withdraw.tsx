// SPDX-License-Identifier: GPL-3.0-or-later
// The withdrawal form in three steps. It checks what it can on the way, and the app decides.
import { useEffect, useState } from 'preact/hooks'
import type { App, AppState, Offer, Screen, WithdrawForm } from '../app/app.js'
import { formatAddress, parseAddress, parseAmount, testAddress } from '../app/format.js'
import type { Problem } from '../app/problem.js'
import { useUi } from './context.js'
import { Page, type Step } from './page.js'
import { AddressRow, Alert, Amount, Button, Option, Row, Text } from './parts.js'

export interface Draft {
  readonly amount: 'all' | string
  readonly small: boolean
  /** An address made up for the test. Nobody holds its key. */
  readonly fresh: string
  /** The person's own address, if they want to use one. */
  readonly other?: string
}
export const newDraft = (): Draft => ({
  amount: 'all',
  small: false,
  fresh: formatAddress(testAddress()),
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
  readonly change: (part: Partial<Draft>) => void
  readonly go: (step: Step, problem?: Problem) => void
}

const formOf = ({ amount, small, fresh, other }: Draft): WithdrawForm => ({
  amount,
  small,
  destination: other ?? fresh,
})
const mostOf = ({ all, small }: Offer, draft: Draft) => (draft.small ? all + small : all)
/** What the draft sends, or `undefined` while the amount can't be read. */
const sends = (offer: Offer, draft: Draft) =>
  draft.amount === 'all' ? mostOf(offer, draft) : parseAmount(draft.amount)

/** Why an amount can't go on to the next step. */
function refusal({ screen, state: { wallet }, draft }: Props): Problem | undefined {
  const amount = sends(screen, draft)
  if (amount === undefined || (draft.amount !== 'all' && amount === 0n)) return 'amount'
  if (amount > wallet.balance) return 'balance'
  // More can be approved while the form is open, so the wallet of this moment counts. The app
  // decides about money that is still in review.
  const { small } = wallet
  const rest = wallet.available - small
  if (small > 0n && !draft.small) {
    if (rest === 0n) return 'only small'
    if (amount > rest && amount <= wallet.available) return 'needs small'
  }
  return amount === 0n ? 'waiting' : undefined
}

function AmountStep(props: StepProps) {
  const { app, state, screen, draft, problem, change, go } = props
  const { texts, money } = useUi()
  const t = texts.withdraw
  const most = mostOf(screen, draft)
  const all = draft.amount === 'all'
  const amount = sends(screen, draft)
  const next = () => {
    const refused = refusal(props)
    go(refused ? 'amount' : 'destination', refused)
  }
  const action = <Button onClick={next} text={amount ? t.nextWith(money(amount)) : t.next} />
  return (
    <Page
      {...{ app, look: 'task', topic: 'withdraw', step: 'amount', title: t.title }}
      back={() => app.home()}
      actions={action}
    >
      <div class="options" role="radiogroup" aria-label={t.step.amount}>
        <Option
          {...{ group: 'amount', title: t.allName, label: t.all(money(most)), checked: all }}
          value={texts.usdc(money(most))}
          choose={() => change({ amount: 'all' })}
        />
        <Option
          {...{ group: 'amount', title: t.part, label: t.part, hint: t.partHint, checked: !all }}
          choose={() => change({ amount: '' })}
        />
      </div>
      {!all && (
        <label class="field number">
          <input
            name="typed-amount"
            inputMode="decimal"
            autocomplete="off"
            aria-label={t.amount}
            placeholder="0"
            value={draft.amount}
            onInput={(e) => change({ amount: e.currentTarget.value })}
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
      <Alert problem={problem} />
    </Page>
  )
}

function DestinationStep({ app, draft, problem, change, go }: StepProps) {
  const { texts } = useUi()
  const t = texts.withdraw
  const own = draft.other !== undefined
  const next = () => {
    const good = parseAddress(draft.other ?? draft.fresh) !== undefined
    go(good ? 'review' : 'destination', good ? undefined : 'address')
  }
  return (
    <Page
      {...{ app, look: 'task', topic: 'withdraw', step: 'destination', title: t.destination }}
      back={() => go('amount')}
      actions={<Button onClick={next} text={t.next} />}
    >
      <Text text={t.destinationHint} />
      <div class="options" role="radiogroup" aria-label={t.step.destination}>
        <Option
          {...{ group: 'destination', title: t.fresh, checked: !own }}
          hint={t.freshHint}
          choose={() => change({ other: undefined })}
        />
        <Option
          {...{ group: 'destination', title: t.other, hint: t.otherHint, checked: own }}
          choose={() => change({ other: '' })}
        />
      </div>
      {own && (
        <label class="field">
          <input
            name="typed-address"
            autocomplete="off"
            autocapitalize="none"
            spellcheck={false}
            aria-label={t.step.destination}
            placeholder={t.placeholder}
            value={draft.other}
            onInput={(e) => change({ other: e.currentTarget.value })}
          />
        </label>
      )}
      <Alert problem={problem} />
    </Page>
  )
}

function ReviewStep({ app, state, screen, draft, problem, go }: StepProps) {
  const { texts, money } = useUi()
  const t = texts.withdraw
  const amount = sends(screen, draft) ?? 0n
  const form = formOf(draft)
  const action = <Button onClick={() => void app.withdraw(form)} text={t.submit(money(amount))} />
  return (
    <Page
      {...{ app, look: 'task', topic: 'withdraw', step: 'review', title: t.review }}
      back={() => go('destination')}
      actions={action}
    >
      <Amount value={amount} />
      <div class="panel">
        <AddressRow name={t.to} address={parseAddress(form.destination) ?? 0n} />
        <Row name={t.left} value={texts.usdc(money(state.wallet.balance - amount))} />
      </div>
      <Text text={t.final} />
      <Alert problem={problem} />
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
]
/** Where the person can fix what the app refused. */
function stepOf(problem: Problem | undefined): Step {
  if (!problem || ABOUT_THE_AMOUNT.includes(problem)) return 'amount'
  return problem === 'address' ? 'destination' : 'review'
}

export function Withdraw(props: Props) {
  const { screen, draft, setDraft } = props
  const [at, setAt] = useState({ step: stepOf(screen.problem), problem: screen.problem })
  useEffect(() => {
    if (screen.problem) setAt({ step: stepOf(screen.problem), problem: screen.problem })
  }, [screen])
  const go = (step: Step, problem?: Problem) => setAt({ step, problem })
  const change = (part: Partial<Draft>) => {
    setDraft({ ...draft, ...part })
    setAt({ step: at.step, problem: undefined })
  }
  const all = { ...props, problem: at.problem, go, change }
  if (at.step === 'amount') return <AmountStep {...all} />
  return at.step === 'destination' ? <DestinationStep {...all} /> : <ReviewStep {...all} />
}

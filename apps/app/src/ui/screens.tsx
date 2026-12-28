// SPDX-License-Identifier: GPL-3.0-or-later
// The screens. They draw the app's state and pass on what the person does, and decide nothing.
import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { App, AppState, Offer, Screen, WithdrawForm } from '../app/app.js'
import { formatAddress, formatAmount, testAddress } from '../app/format.js'
import type { Problem } from '../app/problem.js'
import { texts } from './texts.js'

type Of<Name extends Screen['name']> = Extract<Screen, { name: Name }>
interface Props<Name extends Screen['name']> {
  readonly app: App
  readonly state: AppState
  readonly screen: Of<Name>
}

interface PageProps {
  readonly app: App
  readonly title: string
  readonly children: ComponentChildren
}

/** The part every screen shares: the notice that this is a test, and the title. */
function Page({ app, title, children }: PageProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  // A screen reader starts each screen at its title.
  useEffect(() => heading.current?.focus(), [title])
  return (
    <>
      <header>
        <p class="simulated">{app.simulated ? texts.simulated : texts.testNetwork}</p>
      </header>
      <main>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {children}
      </main>
    </>
  )
}

const Alert = ({ problem }: { problem: Problem | undefined }) => (
  <p class="problem" role="alert">
    {problem && texts.problems[problem]}
  </p>
)

function Start({ app, screen }: Props<'start'>) {
  return (
    <Page app={app} title={texts.start.title}>
      <p>{texts.start.body}</p>
      <p class="warning">{texts.start.closing}</p>
      <Alert problem={screen.problem} />
      <button type="button" onClick={() => app.create()}>
        {texts.start.create}
      </button>
    </Page>
  )
}

function Incoming({ state: { wallet, paying } }: { state: AppState }) {
  const reviewing = wallet.balance - wallet.available
  return (
    <div role="status">
      {reviewing > 0n && <p>{texts.home.reviewing(formatAmount(reviewing))}</p>}
      {reviewing > 0n && <p>{texts.home.reviewingHint}</p>}
      {paying && reviewing === 0n && <p>{texts.home.coming}</p>}
      {paying && <progress aria-label={texts.home.coming} />}
      {!paying && wallet.balance === 0n && <p>{texts.home.empty}</p>}
      {wallet.available > 0n && <p>{texts.home.available(formatAmount(wallet.available))}</p>}
    </div>
  )
}

const Updating = () => (
  <div role="status">
    <p>{texts.home.updating}</p>
    <progress aria-label={texts.home.updating} />
  </div>
)

function Home({ app, state, screen }: Props<'home'>) {
  const problem = screen.problem ?? state.paymentProblem
  // While it is read again nobody knows the balance, so the old one isn't shown as if it were.
  const updating = state.outdated && !screen.problem
  return (
    <Page app={app} title={texts.home.title}>
      {updating ? (
        <Updating />
      ) : (
        <p class="amount">
          {formatAmount(state.wallet.balance)} {texts.currency}
        </p>
      )}
      {!updating && <Incoming state={state} />}
      {!updating && state.wallet.setAside > 0 && <p>{texts.home.setAside}</p>}
      {screen.problem && <p>{texts.home.outdated}</p>}
      {state.paymentProblem && <p>{texts.home.paymentLost}</p>}
      <Alert problem={problem} />
      {problem && (
        <button type="button" onClick={() => app.home()}>
          {texts.home.check}
        </button>
      )}
      {!screen.problem && !updating && state.wallet.available > 0n && (
        <button type="button" onClick={() => app.openWithdraw()}>
          {texts.home.withdraw}
        </button>
      )}
      {app.simulated ? (
        <button type="button" class="second" disabled={state.paying} onClick={() => app.receive()}>
          {texts.home.receive}
        </button>
      ) : (
        <>
          <p>{texts.home.address}</p>
          <p class="address">{app.address}</p>
        </>
      )}
      <p class="warning">{texts.home.closing}</p>
    </Page>
  )
}

function AmountFields({ offer, limit, form, change }: AmountProps) {
  const all = form.amount === 'all'
  const sends = form.small ? offer.all + offer.small : offer.all
  return (
    <fieldset>
      <legend class="hidden">{texts.withdraw.title}</legend>
      <label>
        <input type="radio" name="how" checked={all} onChange={() => change({ amount: 'all' })} />
        {texts.withdraw.all(formatAmount(sends))}
      </label>
      {all && offer.small > 0n && (
        <label class="extra">
          <input
            type="checkbox"
            checked={form.small === true}
            onChange={(e) => change({ small: e.currentTarget.checked })}
          />
          {texts.withdraw.small(formatAmount(offer.small), formatAmount(limit))}
        </label>
      )}
      <label>
        <input type="radio" name="how" checked={!all} onChange={() => change({ amount: '' })} />
        {texts.withdraw.part}
      </label>
      {!all && (
        <label class="field">
          {texts.withdraw.amount}
          <input
            name="amount"
            inputMode="decimal"
            autocomplete="off"
            value={form.amount}
            onInput={(e) => change({ amount: e.currentTarget.value })}
          />
        </label>
      )}
    </fieldset>
  )
}
interface AmountProps {
  readonly offer: Offer
  readonly limit: bigint
  readonly form: WithdrawForm
  readonly change: (part: Partial<WithdrawForm>) => void
}

function Withdraw({ app, form, setForm, screen }: Props<'withdraw'> & FormState) {
  const change = (part: Partial<WithdrawForm>) => setForm({ ...form, ...part })
  const submit = (e: Event) => {
    e.preventDefault()
    void app.withdraw(form)
  }
  return (
    <Page app={app} title={texts.withdraw.title}>
      <form onSubmit={submit} noValidate>
        <AmountFields offer={screen} limit={app.smallPayment} form={form} change={change} />
        <label class="field">
          {texts.withdraw.destination}
          <input
            name="destination"
            autocomplete="off"
            autocapitalize="none"
            spellcheck={false}
            aria-describedby="destination-hint"
            value={form.destination}
            onInput={(e) => change({ destination: e.currentTarget.value })}
          />
        </label>
        <p id="destination-hint">{texts.withdraw.destinationHint}</p>
        <p>{texts.withdraw.final}</p>
        <Alert problem={screen.problem} />
        <button type="submit">{texts.withdraw.submit}</button>
        <button type="button" class="second" onClick={() => app.home()}>
          {texts.back}
        </button>
      </form>
    </Page>
  )
}

const SLOW_AFTER = 8

/** Nobody can say how far a proof is, so the bar only moves and the seconds count. */
function Wait({ app, screen: { task } }: Props<'wait'>) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  const step = task === 'create' ? task : task.step
  return (
    <Page app={app} title={texts.wait[step]}>
      <progress aria-label={texts.wait[step]} />
      <p>{texts.wait.seconds(seconds)}</p>
      <div role="status">
        {task !== 'create' && task.parts > 1 && <p>{texts.wait.part(task.part, task.parts)}</p>}
        {step === 'prepare again' && <p>{texts.wait.again}</p>}
        <p>{seconds < SLOW_AFTER ? texts.wait.stay : texts.wait.slow}</p>
      </div>
    </Page>
  )
}

function Stopped({ app, screen }: Props<'stopped'>) {
  const { problem, sent, amount } = screen
  const unknown = problem === 'unknown'
  return (
    <Page app={app} title={unknown ? texts.stopped.unknownTitle : texts.stopped.title}>
      <Alert problem={problem} />
      {sent > 0n && <p>{texts.stopped.partSent(formatAmount(sent), formatAmount(amount))}</p>}
      {sent > 0n && <p>{unknown ? texts.stopped.restUnknown : texts.stopped.restKept}</p>}
      {sent === 0n && !unknown && problem !== 'spent' && <p>{texts.stopped.nothingSent}</p>}
      <button type="button" onClick={() => app.retry()}>
        {unknown ? texts.stopped.check : texts.stopped.retry}
      </button>
      {!unknown && (
        <button type="button" class="second" onClick={() => app.home()}>
          {texts.back}
        </button>
      )}
    </Page>
  )
}

function Done({ app, screen }: Props<'done'>) {
  return (
    <Page app={app} title={texts.done.title}>
      <p>{texts.done.body(formatAmount(screen.amount))}</p>
      <p class="address">{formatAddress(screen.destination)}</p>
      <button type="button" onClick={() => app.home()}>
        {texts.done.close}
      </button>
    </Page>
  )
}

interface FormState {
  readonly form: WithdrawForm
  readonly setForm: (form: WithdrawForm) => void
}
const freshForm = (): WithdrawForm => ({
  amount: 'all',
  destination: formatAddress(testAddress()),
})

export function Root({ app, state }: { app: App; state: AppState }) {
  const { screen } = state
  // Kept here so that a refused form comes back as it was. Home starts a new one.
  const [form, setForm] = useState(freshForm)
  useEffect(() => {
    if (screen.name === 'home') setForm(freshForm())
  }, [screen.name])
  switch (screen.name) {
    case 'start':
      return <Start {...{ app, state, screen }} />
    case 'home':
      return <Home {...{ app, state, screen }} />
    case 'withdraw':
      return <Withdraw {...{ app, state, screen, form, setForm }} />
    case 'wait':
      return <Wait {...{ app, state, screen }} />
    case 'stopped':
      return <Stopped {...{ app, state, screen }} />
    case 'done':
      return <Done {...{ app, state, screen }} />
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// The balance, what is on its way, and the one thing to do next.
import { useEffect, useState } from 'preact/hooks'
import type { App, AppState, Screen } from '../app/app.js'
import { useUi } from './context.js'
import { Icon } from './icons.js'
import { Page } from './page.js'
import { Alert, Amount, Button, Text } from './parts.js'
import { Phrases } from './phrases.js'
import { plain } from './texts/index.js'

const COVER_AFTER_MS = 10_000

interface CoverProps {
  readonly shown: boolean
  readonly setShown: (shown: boolean) => void
}

/** The balance starts covered. */
function Cover({ shown, setShown }: CoverProps) {
  const t = useUi().texts.home
  return (
    <button
      type="button"
      class="cover"
      aria-label={shown ? t.hideLabel : t.showLabel}
      onClick={() => setShown(!shown)}
    >
      <Icon name="eye" />
      {shown ? t.hide : t.show}
    </button>
  )
}

function Balance({ value, shown }: { value: bigint; shown: boolean }) {
  const { texts } = useUi()
  if (shown) return <Amount value={value} />
  return (
    <p class="amount covered">
      <span role="img" aria-label={texts.home.covered} class="dots" />{' '}
      <small aria-hidden="true">USDC</small>
    </p>
  )
}

const Moving = ({ text }: { text: string }) => (
  <>
    <Text strong text={text} />
    <progress aria-label={plain(text)} />
  </>
)

function News({ state: { wallet, paying } }: { state: AppState }) {
  const t = useUi().texts.home
  const reviewing = wallet.balance > wallet.available
  if (reviewing && wallet.available === 0n) return <Moving text={t.reviewing} />
  if (paying) return <Moving text={reviewing ? t.partReady : t.coming} />
  if (wallet.balance === 0n) {
    return (
      <>
        <h2>
          <Phrases text={t.empty} />
        </h2>
        <Text text={t.emptyHint} />
      </>
    )
  }
  return (
    <div class="news">
      <Icon name="arrived" />
      <Text strong text={reviewing ? t.partReady : t.ready} />
    </div>
  )
}

interface HomeProps {
  readonly app: App
  readonly state: AppState
  readonly screen: Extract<Screen, { name: 'home' }>
}

function Actions({ app, state, screen }: HomeProps) {
  const t = useUi().texts.home
  const problem = screen.problem ?? state.paymentProblem
  const canWithdraw = !screen.problem && !state.outdated && state.wallet.available > 0n
  return (
    <>
      {problem && <Button onClick={() => app.home()} text={t.check} />}
      {canWithdraw && (
        <Button quiet={!!problem} onClick={() => app.openWithdraw()} text={t.withdraw} />
      )}
      {app.simulated && (
        <Button
          quiet={canWithdraw || !!problem}
          disabled={state.paying}
          onClick={() => app.receive()}
          text={t.receive}
        />
      )}
    </>
  )
}

export function Home({ app, state, screen }: HomeProps) {
  const t = useUi().texts.home
  const problem = screen.problem ?? state.paymentProblem
  // While it is read again nobody knows the balance, so the old one isn't shown.
  const updating = state.outdated && !screen.problem
  const known = !state.outdated
  const { balance } = state.wallet
  const [shown, setShown] = useState(false)
  // It covers itself again, also while the balance is read anew.
  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => setShown(false), COVER_AFTER_MS)
    return () => clearTimeout(timer)
  }, [shown])
  return (
    <Page
      {...{ app, look: 'home', topic: 'home', title: t.title, quietTitle: true }}
      actions={<Actions {...{ app, state, screen }} />}
    >
      {/* A screen reader says the balance when it shows, before it covers itself again. */}
      <div role="status">
        {known && <Balance value={balance} shown={shown || balance === 0n} />}
      </div>
      {known && balance > 0n && <Cover {...{ shown, setShown }} />}
      {/* It stays when the news change, so that a screen reader says them. */}
      <div role="status">
        {updating && <Moving text={t.updating} />}
        {!updating && !problem && <News state={state} />}
      </div>
      {known && state.wallet.setAside > 0 && <Text text={t.setAside} />}
      {screen.problem && <Text text={t.outdated} />}
      {state.paymentProblem && <Text text={t.paymentLost} />}
      <Alert problem={problem} />
      {!app.simulated && (
        <div>
          <Text text={t.address} />
          <p class="code">{app.address}</p>
        </div>
      )}
    </Page>
  )
}

// SPDX-License-Identifier: GPL-3.0-or-later
// The balance, what is on its way, and the one thing to do next.
import { useEffect, useState } from 'preact/hooks'
import type { App, AppState, Screen } from '../app/app.js'
import { useUi } from './context.js'
import { Icon } from './icons.js'
import { Page } from './page.js'
import { Alert, Button, Text } from './parts.js'
import { Phrases } from './phrases.js'
import { plain } from './texts/index.js'

const COVER_AFTER_MS = 10_000

interface CoverProps {
  readonly shown: boolean
  readonly setShown: (shown: boolean) => void
}

/** The balance starts covered, and covers itself again. */
function Cover({ shown, setShown }: CoverProps) {
  const t = useUi().texts.home
  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => setShown(false), COVER_AFTER_MS)
    return () => clearTimeout(timer)
  }, [shown])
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
  const { texts, money } = useUi()
  return (
    <p class={shown ? 'amount' : 'amount covered'}>
      {shown ? money(value) : <span role="img" aria-label={texts.home.covered} class="dots" />}{' '}
      <small>USDC</small>
    </p>
  )
}

const Moving = ({ text }: { text: string }) => (
  <div role="status">
    <Text strong text={text} />
    <progress aria-label={plain(text)} />
  </div>
)

function News({ state: { wallet, paying } }: { state: AppState }) {
  const t = useUi().texts.home
  const reviewing = wallet.balance > wallet.available
  if (reviewing && wallet.available === 0n) return <Moving text={t.reviewing} />
  if (paying) return <Moving text={reviewing ? t.partReady : t.coming} />
  if (wallet.balance === 0n) {
    return (
      <div role="status">
        <h2>
          <Phrases text={t.empty} />
        </h2>
        <Text text={t.emptyHint} />
      </div>
    )
  }
  return (
    <div class="news" role="status">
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
  // While it is read again nobody knows the balance, so the old one isn't shown as if it were.
  const updating = state.outdated && !screen.problem
  const { balance } = state.wallet
  const [shown, setShown] = useState(false)
  const cover = !updating && balance > 0n && <Cover {...{ shown, setShown }} />
  return (
    <Page
      {...{ app, look: 'home', topic: 'home', title: t.title, beside: cover }}
      actions={<Actions {...{ app, state, screen }} />}
    >
      {updating ? (
        <Moving text={t.updating} />
      ) : (
        <Balance value={balance} shown={shown || balance === 0n} />
      )}
      {!updating && !problem && <News state={state} />}
      {!updating && state.wallet.setAside > 0 && <Text text={t.setAside} />}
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

// SPDX-License-Identifier: GPL-3.0-or-later
// What came in and what went out, and a receipt for each.
import { useState } from 'preact/hooks'
import { type App, type AppState, type Screen, UNREAD } from '../app/app.js'
import { formatAddress } from '../app/format.js'
import type { Activity as Entry } from '../wallet/activity.js'
import { useUi } from './context.js'
import { Icon } from './icons.js'
import { Page } from './page.js'
import { Amount, Button, Message, Row, Text, WholeAddressRow } from './parts.js'
import { Phrases } from './phrases.js'
import { canShare, copy, share } from './share.js'
import { plain } from './texts/index.js'
import { when } from './when.js'

/** Entries that show at first, and how many more each tap adds. */
const AT_ONCE = 30

/** The words for an entry, in the language of the app. */
function useWords() {
  const { language, texts, money } = useUi()
  const t = texts.activity
  return {
    state: (entry: Entry) => (entry.kind === 'received' ? t.states[entry.state] : t.done),
    time: ({ time }: Entry) => (time === undefined ? undefined : when(language, time)),
    signed: ({ kind, amount }: Entry) => `${kind === 'received' ? '+' : '−'}${money(amount)}`,
  }
}

function Line({ entry, open }: { readonly entry: Entry; readonly open: () => void }) {
  const t = useUi().texts.activity
  const words = useWords()
  const waits = entry.kind === 'received' && entry.state !== 'ready'
  return (
    <li>
      <button type="button" class="entry" onClick={open}>
        <span class="strong">{t.kinds[entry.kind]}</span>{' '}
        <span class="sum">{words.signed(entry)} USDC</span>{' '}
        <span class="detail">
          {/* A time stays on one line. */}
          {[waits && words.state(entry), words.time(entry)?.replaceAll(' ', '\u00a0')]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </button>
    </li>
  )
}

interface ReceiptProps {
  readonly app: App
  readonly entry: Entry
  readonly back: () => void
}

/** The receipt as a text. It has the transaction's number and no link, because apps open links to preview them. */
function useReceipt(entry: Entry): string {
  const { texts } = useUi()
  const t = texts.activity
  const words = useWords()
  const { money } = useUi()
  const time = words.time(entry)
  return [
    `Galeon · ${t.kinds[entry.kind]}`,
    texts.usdc(money(entry.amount)),
    `${t.state}: ${words.state(entry)}`,
    ...(time ? [`${t.time}: ${time}`] : []),
    ...(entry.kind === 'public' ? [`${t.to}: ${formatAddress(entry.destination)}`] : []),
    `${t.transaction}: 0x${entry.tx}`,
    plain(texts.testNetwork),
  ].join('\n')
}

function Receipt({ app, entry, back }: ReceiptProps) {
  const t = useUi().texts.activity
  const words = useWords()
  const text = useReceipt(entry)
  const [said, say] = useState<{ text: string; tries: number }>()
  const time = words.time(entry)
  const page = app.explorerPage(entry.tx)
  const shares = canShare()
  const hand = async () => {
    const worked = await (shares ? share(text) : copy(text))
    const news = worked ? (shares ? undefined : t.copied) : t.notShared
    say((before) => (news ? { text: news, tries: (before?.tries ?? 0) + 1 } : undefined))
  }
  return (
    <Page
      {...{ look: 'task', topic: 'home', title: t.kinds[entry.kind], back }}
      actions={<Button quiet onClick={() => void hand()} text={shares ? t.share : t.copy} />}
    >
      <Amount value={entry.amount} />
      <div class="panel">
        <Row name={t.state} value={words.state(entry)} />
        {time && <Row name={t.time} value={time} />}
        {entry.kind === 'public' && <WholeAddressRow name={t.to} address={entry.destination} />}
      </div>
      {page && entry.kind === 'sent' && entry.paidOut && <Text text={t.unnamed} />}
      {page && (
        <div class="lookup">
          <a
            class="link"
            href={page}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${plain(t.explorer)}, ${t.newTab}`}
          >
            <Phrases text={t.explorer} />
            <Icon name="outside" />
          </a>
          <Text text={t.explorerKnows} />
        </div>
      )}
      <Message role="status" text={said?.text} tries={said?.tries} />
    </Page>
  )
}

interface Props {
  readonly app: App
  readonly state: AppState
  readonly screen: Extract<Screen, { name: 'activity' }>
}

export function Activity({ app, state, screen }: Props) {
  const t = useUi().texts.activity
  const [chosen, choose] = useState<string>()
  const [most, setMost] = useState(AT_ONCE)
  const { activity } = state.wallet
  // An empty list means nothing until the vault was read.
  const updating = !screen.problem && (state.outdated || state.wallet === UNREAD)
  // By its name, so that the receipt follows a payment that is approved meanwhile.
  const entry = activity.find(({ id }) => id === chosen)
  if (entry) return <Receipt {...{ app, entry }} back={() => choose(undefined)} />
  return (
    <Page
      {...{ look: 'task', topic: 'home', title: t.title }}
      back={() => app.home()}
      actions={
        activity.length > most && (
          <Button quiet onClick={() => setMost(most + AT_ONCE)} text={t.more} />
        )
      }
    >
      <Message role="status" text={screen.problem && t.outdated} />
      {updating && (
        <>
          <Text text={t.updating} />
          <progress aria-label={plain(t.updating)} />
        </>
      )}
      {activity.length === 0 && !updating && !screen.problem && (
        <>
          <Text strong text={t.empty} />
          <Text text={t.emptyHint} />
        </>
      )}
      {activity.length > 0 && (
        <ul class="panel entries">
          {activity.slice(0, most).map((one) => (
            <Line key={one.id} entry={one} open={() => choose(one.id)} />
          ))}
        </ul>
      )}
    </Page>
  )
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Taking a payment back in the open. It says what that gives up right before the button that does
// it. With several payments, choosing one is a screen of its own.
import { useState } from 'preact/hooks'
import type { App, Screen } from '../app/app.js'
import { useUi } from './context.js'
import { Icon } from './icons.js'
import { Page } from './page.js'
import { Button, Option, Text } from './parts.js'
import { parseAddress } from '../app/format.js'
import { Phrases } from './phrases.js'
import { PublicCard } from './public-card.js'
import { plain } from './texts/index.js'

type ReturnScreen = Extract<Screen, { name: 'return' }>
type Note = ReturnScreen['notes'][number]

interface ChooseProps {
  readonly app: App
  readonly notes: ReturnScreen['notes']
  readonly chosen: Note
  readonly choose: (note: Note) => void
  readonly next: () => void
}

function Choose({ app, notes, chosen, choose, next }: ChooseProps) {
  const { texts, money } = useUi()
  const t = texts.return
  return (
    <Page
      {...{ look: 'task', topic: 'return', step: 'amount', title: t.choose }}
      back={() => app.home()}
      actions={<Button onClick={next} text={texts.withdraw.nextWith(money(chosen.note.value))} />}
    >
      <div class="options" role="radiogroup" aria-label={plain(t.choose)}>
        {notes.map((note) => (
          <Option
            key={note.nullifier}
            {...{ group: 'payment', checked: note === chosen }}
            title={note.returning ? t.returning : note.approved ? t.checked : t.waiting}
            value={texts.usdc(money(note.note.value))}
            choose={() => choose(note)}
          />
        ))}
      </div>
    </Page>
  )
}

interface ConfirmProps {
  readonly app: App
  readonly chosen: Note
  /** The person's address is known to have some ETH. */
  readonly funded?: boolean
  readonly back: () => void
}

function Confirm({ app, chosen, funded, back }: ConfirmProps) {
  const { texts, money } = useUi()
  const t = texts.return
  const { open } = texts.privacy
  const { value } = chosen.note
  const send = () => void app.returnInPublic(chosen.nullifier)
  return (
    <Page
      {...{ look: 'task', topic: 'return', step: 'review', title: t.title(money(value)), back }}
      actions={<Button onClick={send} text={t.open} />}
    >
      <PublicCard
        from={chosen.change ? open.fromChange : open.from}
        whose={open.to}
        to={parseAddress(app.address ?? '') ?? 0n}
        amount={value}
      >
        <Text strong text={open.nothingHidden} />
      </PublicCard>
      <p class="caution">
        <Icon name="warning" />
        <Phrases text={t.stays} />
      </p>
      {!funded && <Text text={t.needs} />}
    </Page>
  )
}

interface Props {
  readonly app: App
  readonly screen: ReturnScreen
}

export function PublicReturn({ app, screen: { notes, funded } }: Props) {
  const several = notes.length > 1
  const [chosen, choose] = useState(notes[0])
  const [choosing, setChoosing] = useState(several)
  if (choosing)
    return <Choose {...{ app, notes, chosen, choose }} next={() => setChoosing(false)} />
  return (
    <Confirm {...{ app, chosen, funded }} back={() => (several ? setChoosing(true) : app.home())} />
  )
}

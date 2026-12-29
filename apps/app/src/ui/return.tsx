// SPDX-License-Identifier: GPL-3.0-or-later
// Taking a payment back in the open. It says what everyone will see before the button that does it.
import { useState } from 'preact/hooks'
import type { App, Screen } from '../app/app.js'
import { parseAddress } from '../app/format.js'
import { useUi } from './context.js'
import { Page } from './page.js'
import { Amount, Button, Option, Text, WholeAddressRow } from './parts.js'
import { plain } from './texts/index.js'

interface Props {
  readonly app: App
  readonly screen: Extract<Screen, { name: 'return' }>
}

export function PublicReturn({ app, screen: { notes } }: Props) {
  const { texts, money } = useUi()
  const t = texts.return
  const [chosen, setChosen] = useState(notes[0])
  const { value } = chosen.note
  return (
    <Page
      {...{ look: 'task', topic: 'return', step: 'review', title: t.title }}
      back={() => app.home()}
      actions={
        <Button
          onClick={() => void app.returnInPublic(chosen.nullifier)}
          text={t.submit(money(value))}
        />
      }
    >
      {notes.length === 1 && <Amount value={value} />}
      {!chosen.approved && !chosen.returning && <Text text={t.wait} />}
      <Text strong text={chosen.change ? t.changeWarning : t.warning} />
      <Text strong text={t.stays} />
      <Text text={t.needs} />
      {notes.length > 1 && (
        <div class="options" role="radiogroup" aria-label={plain(t.choose)}>
          {notes.map((note) => (
            <Option
              key={note.nullifier}
              {...{ group: 'payment', checked: note === chosen }}
              title={note.returning ? t.returning : note.approved ? t.checked : t.waiting}
              value={texts.usdc(money(note.note.value))}
              hint={note.change ? t.leftover : undefined}
              choose={() => setChosen(note)}
            />
          ))}
        </div>
      )}
      <div class="panel">
        <WholeAddressRow name={t.to} address={parseAddress(app.address ?? '') ?? 0n} />
      </div>
    </Page>
  )
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Coming back to a wallet with its 12 words.
import { PHRASE_WORDS } from '@galeon/wallet-core'
import { useState } from 'preact/hooks'
import type { App } from '../app/app.js'
import type { Refusal, RestoreScreen } from '../app/words.js'
import { useUi } from './context.js'
import { Page } from './page.js'
import { Button, Message, Text } from './parts.js'
import { onEnter, SECRET } from './secret.js'
import type { Texts } from './texts/index.js'

/** More unknown words than these, or longer ones, would fill the screen. */
const MOST_UNKNOWN = 3
const MOST_LETTERS = 16
const short = (word: string) =>
  word.length > MOST_LETTERS ? `${word.slice(0, MOST_LETTERS)}…` : word

function explain(t: Texts['words'], refusal: Refusal): string {
  switch (refusal.problem) {
    case 'unknown words': {
      const words = refusal.unknown
        .slice(0, MOST_UNKNOWN)
        .map(({ place, word }) => `${place} «${short(word)}»`)
      const more = refusal.unknown.length - words.length
      const all = words.join(', | ') + (more > 0 ? ` | ${t.more(String(more))}` : '')
      return t.unknown(all, words.length > 1)
    }
    case 'word count':
      return refusal.count ? t.count(String(refusal.count)) : t.empty
    case 'mismatch':
      return t.mismatch
    case 'no wallet':
      return t.noWallet
    case 'several wallets':
      return t.several
    default:
      return t[refusal.problem]
  }
}

interface Props {
  readonly app: App
  readonly screen: RestoreScreen
}

export function Restore({ app, screen: { looking, refusal } }: Props) {
  const t = useUi().texts.words
  const [typed, setTyped] = useState('')
  const [tries, setTries] = useState(0)
  const open = () => {
    setTries(tries + 1)
    void app.restore(typed)
  }
  // Someone who copies a list presses Enter after each word, and that only starts a new line.
  const complete = (typed.match(/[\p{L}\p{M}]+/gu) ?? []).length >= PHRASE_WORDS
  if (looking) {
    return (
      <Page {...{ look: 'wait', topic: 'words', title: t.looking, canExit: false, filled: 0.5 }}>
        <progress aria-label={t.looking.replace(' | ', ' ')} />
        <Text text={t.lookingHint} />
      </Page>
    )
  }
  return (
    <Page
      {...{ look: 'task', topic: 'words', title: t.restoreTitle, canExit: false }}
      back={() => app.start()}
      actions={<Button onClick={open} text={t.open} />}
    >
      <Text text={t.restoreHint} />
      <div class="field phrase-field">
        <textarea
          {...SECRET}
          name="words"
          rows={3}
          enterkeyhint={complete ? 'go' : 'enter'}
          aria-label={t.field}
          aria-invalid={!!refusal}
          aria-describedby={refusal && 'problem'}
          value={typed}
          onKeyDown={complete ? onEnter(open) : undefined}
          onInput={(e) => setTyped(e.currentTarget.value)}
        />
      </div>
      {/* It can repeat a word the person wrote, so it isn't translated either. */}
      <div translate={false}>
        <Message id="problem" role="alert" text={refusal && explain(t, refusal)} tries={tries} />
      </div>
    </Page>
  )
}

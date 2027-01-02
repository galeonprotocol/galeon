// SPDX-License-Identifier: GPL-3.0-or-later
// The 12 words of a new wallet. The code to get paid shows only after three of them are checked.
import { useRef, useState } from 'preact/hooks'
import type { App } from '../app/app.js'
import type { WordsScreen } from '../app/words.js'
import { useUi } from './context.js'
import { Page } from './page.js'
import { Alert, Button, Message, Text } from './parts.js'
import { onEnter, SECRET } from './secret.js'

interface Props {
  readonly app: App
  readonly screen: WordsScreen
}

/** To copy by hand, so each word comes with its number. */
function Show({ app, screen: { phrase, language } }: Props) {
  const t = useUi().texts.words
  return (
    <Page
      {...{ look: 'task', topic: 'words', title: t.title, canExit: false }}
      back={() => app.start()}
      actions={<Button onClick={() => app.askWords()} text={t.copied} />}
    >
      <Text text={t.advice} />
      {/* A browser that translates the page would send the words out, and change them. */}
      <ol class="words" role="list" translate={false} lang={language === 'spanish' ? 'es' : 'en'}>
        {phrase.split(' ').map((word, place) => (
          <li key={place}>
            <span>{place + 1}</span> <strong>{word.normalize('NFC')}</strong>
          </li>
        ))}
      </ol>
    </Page>
  )
}

function Check({
  app,
  screen,
}: Props & { readonly screen: { readonly asked: readonly number[] } }) {
  const t = useUi().texts.words
  const { asked, wrong = [] } = screen
  const [answers, setAnswers] = useState<readonly string[]>(asked.map(() => ''))
  const [tries, setTries] = useState(0)
  const fields = useRef<HTMLDivElement>(null)
  const confirm = () => {
    setTries(tries + 1)
    void app.confirmWords(answers)
  }
  const next = (i: number) => () => {
    const field = fields.current?.querySelectorAll('input')[i + 1]
    if (field) field.focus()
    else confirm()
  }
  const places = wrong.map((place) => place + 1).join(', ')
  const joined = places.replace(/, (\d+)$/, ` ${t.and} $1`)
  return (
    <Page
      {...{ look: 'task', topic: 'words', title: t.checkTitle, canExit: false }}
      back={() => app.showWords()}
      actions={<Button onClick={confirm} text={t.confirm} />}
    >
      <Text text={t.checkHint} />
      <div ref={fields} class="asked">
        {asked.map((place, i) => (
          <label key={place} class="field">
            <span>{t.place(String(place + 1))}</span>
            <input
              {...SECRET}
              name={`word-${place + 1}`}
              enterkeyhint={i < asked.length - 1 ? 'next' : 'go'}
              aria-invalid={wrong.includes(place)}
              aria-describedby={wrong.includes(place) ? 'problem' : undefined}
              value={answers[i]}
              onKeyDown={onEnter(next(i))}
              onInput={(e) => setAnswers(answers.with(i, e.currentTarget.value))}
            />
          </label>
        ))}
      </div>
      <Message
        id="problem"
        role="alert"
        text={wrong.length ? t.wrong(joined, wrong.length > 1) : undefined}
        tries={tries}
      />
      <button type="button" class="link" onClick={() => app.showWords()}>
        {t.again}
      </button>
    </Page>
  )
}

/** The words are right and the wallet couldn't be made. */
function Retry({ app, screen }: Props) {
  const t = useUi().texts.words
  return (
    <Page
      {...{ look: 'task', topic: 'words', title: t.checkedTitle, canExit: false }}
      back={() => app.showWords()}
      actions={<Button onClick={() => void app.confirmWords()} text={t.retry} />}
    >
      <Text text={t.checked} />
      <Alert problem={screen.problem} />
    </Page>
  )
}

export function Words({ app, screen }: Props) {
  const { asked, checked } = screen
  if (checked) return <Retry {...{ app, screen }} />
  return asked ? (
    <Check {...{ app, screen: { ...screen, asked } }} />
  ) : (
    <Show {...{ app, screen }} />
  )
}

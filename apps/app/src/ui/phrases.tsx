// SPDX-License-Identifier: GPL-3.0-or-later
// Breaks lines where phrases end, as the site does (apps/site/components/marketing/phrased.tsx).
import { Fragment } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

const SENTENCES = /(?<=[.?!])\s+/
const NBSP = '\u00a0'

/** A number stays with its unit. */
const keepWhole = (phrase: string) => phrase.replace(/(\d) (?=\S)/g, `$1${NBSP}`)

/** With very large text a phrase can be wider than its line. It then wraps word by word. */
function release(sentence: HTMLElement) {
  for (const phrase of sentence.querySelectorAll<HTMLElement>('.phrase')) {
    phrase.classList.remove('wraps')
    const line = parseFloat(getComputedStyle(phrase).lineHeight)
    if (phrase.offsetHeight > line * 1.5) phrase.classList.add('wraps')
  }
}

export function Phrases({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const fit = () => ref.current && release(ref.current)
    fit()
    void document.fonts.ready.then(fit)
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }, [text])
  return (
    <span ref={ref} class="phrases">
      {text.split(SENTENCES).map((sentence, i) => (
        <Fragment key={sentence}>
          {i > 0 && ' '}
          <span class="sentence">
            {sentence.split(' | ').map((phrase, j) => (
              <Fragment key={phrase}>
                {j > 0 && ' '}
                <span class="phrase">{keepWhole(phrase)}</span>
              </Fragment>
            ))}
          </span>
        </Fragment>
      ))}
    </span>
  )
}

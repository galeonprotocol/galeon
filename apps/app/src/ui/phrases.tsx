// SPDX-License-Identifier: GPL-3.0-or-later
// Breaks lines where phrases end, as the site does (apps/site/components/marketing/phrased.tsx).
// The phrases are plain inline text, because a screen reader stops at every inline-block.
import { Fragment } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

const SENTENCES = /(?<=[.?!])\s+/
const NBSP = '\u00a0'

/** A number stays with its unit. */
const keepWhole = (phrase: string) => phrase.replace(/(\d) (?=\S)/g, `$1${NBSP}`)

/** The box that this text fills with lines. */
function boxOf(text: HTMLElement): HTMLElement {
  let box = text
  while (box.parentElement && getComputedStyle(box).display === 'inline') box = box.parentElement
  return box
}

/** The width a line can take in it. */
function room(box: HTMLElement): number {
  const { paddingLeft, paddingRight } = getComputedStyle(box)
  return box.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)
}

/**
 * Keeps each phrase on one line. With very large text a phrase can be wider than its line, and
 * then it wraps word by word.
 */
function keepTogether(text: HTMLElement) {
  const phrases = [...text.querySelectorAll<HTMLElement>('.phrase')]
  // A phrase that is too wide would stretch the box that is measured.
  for (const phrase of phrases) phrase.classList.remove('whole')
  const width = room(boxOf(text))
  for (const phrase of phrases) {
    phrase.classList.add('whole')
    const own = phrase.getBoundingClientRect().width
    // Without a width it is hidden, and it is measured again when it shows.
    if (own === 0 || own > width + 1) phrase.classList.remove('whole')
  }
}

export function Phrases({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const fit = () => keepTogether(element)
    fit()
    void document.fonts.ready.then(fit)
    // Also when it shows for the first time, as in an answer that opens.
    const sizes = new ResizeObserver(fit)
    sizes.observe(boxOf(element))
    return () => sizes.disconnect()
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

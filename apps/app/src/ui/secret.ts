// SPDX-License-Identifier: GPL-3.0-or-later
// Fields where a person writes words of their phrase.

/** Nothing may remember, correct, translate or look up what is written there. */
export const SECRET = {
  autocomplete: 'off',
  autocapitalize: 'none',
  spellcheck: false,
  translate: false,
  // Preact sets a property, and browsers take any text there as "on".
  ref: (field: HTMLElement | null) => field?.setAttribute('autocorrect', 'off'),
} as const

/** Runs when the person presses the keyboard's own button. */
export const onEnter = (next: () => void) => (e: KeyboardEvent) => {
  if (e.key !== 'Enter' || e.repeat || e.isComposing) return
  e.preventDefault()
  next()
}

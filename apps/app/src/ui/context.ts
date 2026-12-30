// SPDX-License-Identifier: GPL-3.0-or-later
// What every screen needs to know: the language, and how to leave.
import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import { formatAmount } from '../app/format.js'
import { LANGUAGES, type Language, type Texts, localAmount } from './texts/index.js'

export interface Ui {
  readonly language: Language
  readonly setLanguage: (language: Language) => void
  /** Closes the wallet and starts over. */
  readonly leave: () => void
}

export const UiContext = createContext<Ui>({ language: 'es', setLanguage() {}, leave() {} })

export function useUi(): Ui & { readonly texts: Texts; readonly money: (value: bigint) => string } {
  const ui = useContext(UiContext)
  const money = (value: bigint) => localAmount(ui.language, formatAmount(value))
  return { ...ui, texts: LANGUAGES[ui.language], money }
}

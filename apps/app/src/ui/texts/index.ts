// SPDX-License-Identifier: GPL-3.0-or-later
import { en } from './en.js'
import { type Texts, es } from './es.js'

export type { Texts }
export type Language = 'es' | 'en'
export const LANGUAGES: Record<Language, Texts> = { es, en }

/**
 * The first language of the device that the app speaks, or English. It runs inside index.html
 * too, before the app loads, so it can't use anything from outside.
 */
export function pickLanguage(device: readonly string[]): Language {
  for (const tag of device) {
    const language = tag.toLowerCase().split('-')[0]
    if (language === 'es' || language === 'en') return language
  }
  return 'en'
}

/** Amounts come with a decimal comma. English writes a point. */
export const localAmount = (language: Language, amount: string): string =>
  language === 'en' ? amount.replace(',', '.') : amount

/** A text as a person reads it, without the marks for line breaks. */
export const plain = (text: string): string => text.replaceAll(' | ', ' ')

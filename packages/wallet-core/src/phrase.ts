// SPDX-License-Identifier: GPL-3.0-or-later
import { mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist as english } from '@scure/bip39/wordlists/english.js'
import { wordlist as spanish } from '@scure/bip39/wordlists/spanish.js'
import { check } from './errors.js'

export type Language = 'english' | 'spanish'

const LISTS: Record<Language, string[]> = { english, spanish }

/** Finds the word list a phrase is valid in. Rejects a phrase valid in none or in both. */
export function phraseLanguage(phrase: string, language?: Language): Language {
  check(typeof phrase === 'string', 'phrase')
  const candidates: Language[] = language ? [language] : ['spanish', 'english']
  const valid = candidates.filter((l) => LISTS[l] && validateMnemonic(phrase, LISTS[l]))
  check(valid.length === 1, 'phrase')
  return valid[0]
}

/** BIP-39 seed of a checked phrase. The caller must not keep the result. */
export function phraseSeed(phrase: string, language?: Language): Uint8Array {
  phraseLanguage(phrase, language)
  return mnemonicToSeedSync(phrase)
}

/** Words in a phrase that {@link readPhrase} takes. */
export const PHRASE_WORDS = 12

/** A typed word that no phrase can have. `place` counts from 1. */
export interface UnknownWord {
  readonly place: number
  readonly word: string
}

export type PhraseProblem =
  | { readonly problem: 'unknown words'; readonly unknown: readonly UnknownWord[] }
  | { readonly problem: 'word count'; readonly count: number }
  /** Every word is on the list, and together they aren't a phrase. */
  | { readonly problem: 'mismatch' }
export type PhraseReading = { readonly phrase: string; readonly language: Language } | PhraseProblem

/** A word as people may type it: without accents or capitals. No two words of a list share one. */
const plain = (word: string): string =>
  word
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .toLowerCase()

const byPlain = (list: readonly string[]) => new Map(list.map((word) => [plain(word), word]))
let lookups: Record<Language, ReadonlyMap<string, string>> | undefined

/** Whether two typed words are the same one of a list. */
export const sameWord = (a: string, b: string): boolean => plain(a.trim()) === plain(b.trim())

/**
 * Reads a phrase that a person typed or pasted, with capitals, missing accents, numbers or any
 * space between the words. What is wrong comes back as a value and never as an error, because it
 * can have words in it and errors end up in logs.
 */
export function readPhrase(text: string): PhraseReading {
  const typed = text.normalize('NFC').split(/[^\p{L}\p{M}\p{Cf}]+/u)
  const words = typed.filter((word) => plain(word))
  lookups ??= { spanish: byPlain(spanish), english: byPlain(english) }
  const readings = (['spanish', 'english'] as const).map((language) => {
    const found = words.map((word) => lookups![language].get(plain(word)))
    const unknown = words.flatMap((word, i) => (found[i] ? [] : [{ place: i + 1, word }]))
    return { language, phrase: found.join(' '), unknown }
  })
  const [first, second] = readings
  // Lists share words but for their accents, so the one that has more of them is meant.
  const closest = second.unknown.length < first.unknown.length ? second : first
  if (closest.unknown.length) return { problem: 'unknown words', unknown: closest.unknown }
  if (words.length !== PHRASE_WORDS) return { problem: 'word count', count: words.length }
  const valid = readings.find(
    ({ language, phrase, unknown }) => !unknown.length && validateMnemonic(phrase, LISTS[language])
  )
  return valid ? { phrase: valid.phrase, language: valid.language } : { problem: 'mismatch' }
}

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

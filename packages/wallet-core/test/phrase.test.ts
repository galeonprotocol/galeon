// SPDX-License-Identifier: GPL-3.0-or-later
import { wordlist as english } from '@scure/bip39/wordlists/english.js'
import { wordlist as spanish } from '@scure/bip39/wordlists/spanish.js'
import { describe, expect, it } from 'vitest'
import { deriveKeys, phraseLanguage, readPhrase, sameWord } from '../src/index.js'
import { CONFIG, PHRASE } from './fixture.js'

const ENGLISH = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
/** As most keyboards write accents. The list has the letter and its accent apart. */
const composed = PHRASE.normalize('NFC')
const read = { phrase: PHRASE.normalize('NFD'), language: 'spanish' }

describe('reading a typed phrase', () => {
  it('takes either list, and gives the exact words of it', () => {
    expect(readPhrase(PHRASE)).toEqual(read)
    expect(readPhrase(ENGLISH)).toEqual({ phrase: ENGLISH, language: 'english' })
  })

  it.each([
    ['capitals', composed.toUpperCase()],
    ['a capital first', composed.replace(/^á/, 'Á')],
    ['no accents', 'abaco '.repeat(11) + 'abierto'],
    ['composed accents', composed],
    ['extra spaces and lines', `\n  ${composed.replaceAll(' ', ' \t \n\u00a0')}  `],
    [
      'numbers and commas',
      composed
        .split(' ')
        .map((w, i) => `${i + 1}. ${w}`)
        .join(', '),
    ],
    ['marks that nobody sees', `\ufeff${composed.replaceAll(' ', ' \u200b')}\u200e`],
  ])('takes %s', (_, text) => {
    expect(readPhrase(text)).toEqual(read)
  })

  it('opens the same wallet as the phrase itself', async () => {
    const typed = readPhrase('  ' + 'ABACO '.repeat(11) + 'Abierto ')
    if (!('phrase' in typed)) throw new Error(typed.problem)
    const keys = await deriveKeys(typed.phrase, CONFIG, { language: typed.language })
    expect(keys.registration).toEqual((await deriveKeys(PHRASE, CONFIG)).registration)
    expect(phraseLanguage(typed.phrase)).toBe(typed.language)
  })

  it('knows every word of both lists without its accents, and never mixes two up', () => {
    for (const list of [spanish, english]) {
      for (let i = 0; i < list.length; i += 12) {
        const words = Array.from({ length: 12 }, (_, k) => list[(i + k) % list.length])
        const typed = words.join(' ').normalize('NFD').replace(/\p{M}/gu, '')
        const got = readPhrase(typed)
        // Most of these aren't phrases, but every word is known.
        if ('phrase' in got) expect(got.phrase).toBe(words.join(' '))
        else expect(got).toEqual({ problem: 'mismatch' })
      }
    }
  })

  it('names the words that are not on the list, by their place', () => {
    const words = composed.split(' ')
    words[2] = 'Cassa'
    words[10] = 'winner' // the other list doesn't count
    expect(readPhrase(words.join(' '))).toEqual({
      problem: 'unknown words',
      unknown: [
        { place: 3, word: 'Cassa' },
        { place: 11, word: 'winner' },
      ],
    })
    expect(readPhrase(ENGLISH.replace('year', 'yaer'))).toEqual({
      problem: 'unknown words',
      unknown: [{ place: 4, word: 'yaer' }],
    })
  })

  it('counts the words', () => {
    for (const text of ['', ' 1 2 3 ', '\u200b']) {
      expect(readPhrase(text)).toEqual({ problem: 'word count', count: 0 })
    }
    expect(readPhrase(composed.split(' ').slice(1).join(' '))).toEqual({
      problem: 'word count',
      count: 11,
    })
    // A longer phrase can be valid, but no wallet here has one.
    const long = 'abandon '.repeat(23) + 'art'
    expect(readPhrase(long)).toEqual({ problem: 'word count', count: 24 })
  })

  it('sees when the words do not belong together', () => {
    const words = ENGLISH.split(' ')
    const swapped = [words[1], words[0], ...words.slice(2)].join(' ')
    for (const text of ['ábaco '.repeat(12), swapped]) {
      expect(readPhrase(text)).toEqual({ problem: 'mismatch' })
    }
  })
})

describe('comparing a typed word', () => {
  it('ignores accents, capitals and spaces, and nothing else', () => {
    expect(sameWord(' ABACO ', 'a\u0301baco')).toBe(true)
    expect(sameWord('ábaco', 'a\u0301baco')).toBe(true)
    expect(sameWord('abaco', 'abac')).toBe(false)
    expect(sameWord('', 'ábaco')).toBe(false)
  })
})

// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest'
import { LANGUAGES, localAmount, pickLanguage, plain } from '../src/ui/texts/index.js'

/** Every text of a language with its path, with sample values where it takes any. */
function all(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]]
  if (typeof value === 'function') return [[path, String(value('1', '2'))]]
  return Object.entries(value as object).flatMap(([key, inner]) => all(inner, `${path}.${key}`))
}

describe('the language of the device', () => {
  it('is the first one the app speaks', () => {
    expect(pickLanguage(['es-CO', 'en'])).toBe('es')
    expect(pickLanguage(['EN-us', 'es'])).toBe('en')
    expect(pickLanguage(['fr-FR', 'es-419'])).toBe('es')
  })

  it('is English when the app speaks none of them', () => {
    expect(pickLanguage(['fr', 'est'])).toBe('en')
    expect(pickLanguage([])).toBe('en')
  })

  it('works on its own, as index.html runs it', () => {
    const alone = new Function(`return ${pickLanguage.toString()}`)() as typeof pickLanguage
    expect(alone(['es-CO'])).toBe('es')
  })
})

describe('texts', () => {
  const languages = Object.values(LANGUAGES).map((texts) => all(texts))

  it('have the same entries in both languages', () => {
    const [first, second] = languages.map((texts) => texts.map(([path]) => path))
    expect(second).toEqual(first)
  })

  it('never name the inner workings', () => {
    const words =
      /bóveda|vault|\bpool|prueba de conocimiento|\bproof|\bgas\b|\bnotas?\b|\bnotes?\b/i
    for (const [path, text] of languages.flat()) expect(text, path).not.toMatch(words)
  })

  it('speak of sending, on any device, and not of a guided test', () => {
    const words = /retir|withdr|teléfono|phone|esta prueba|this test\b|inventad|made-up|showcase/i
    for (const [path, text] of languages.flat()) expect(text, path).not.toMatch(words)
  })

  it('never give the privacy of a send as a score', () => {
    for (const { privacy } of Object.values(LANGUAGES)) {
      for (const [path, text] of all(privacy)) {
        expect(text, path).not.toMatch(/%|\b(high|safe|anonymous|alta|segur[oa]|anónim[oa])\b/i)
      }
      expect(privacy.others(0)).not.toMatch(/0/)
      expect(privacy.others(1)).toMatch(/1 other payment |otro pago /)
      expect(privacy.others(7)).toMatch(/7 (other payments|pagos) /)
    }
  })

  it('mark phrases with single spaces', () => {
    for (const [path, text] of languages.flat()) {
      expect(plain(text), path).not.toMatch(/\||\s{2}/)
    }
  })

  it('have no mark right after a sentence, where it would show on the screen', () => {
    for (const [path, text] of languages.flat()) expect(text, path).not.toMatch(/[.?!] \| /)
  })

  it('write decimals as each language does', () => {
    expect(localAmount('es', '30,50')).toBe('30,50')
    expect(localAmount('en', '30,50')).toBe('30.50')
  })
})

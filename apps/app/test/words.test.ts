// SPDX-License-Identifier: GPL-3.0-or-later
// The words of a new wallet: shown, checked, and only then registered.
import { phraseLanguage } from '@galeon/wallet-core'
import { describe, expect, it, vi } from 'vitest'
import { App } from '../src/app/app.js'
import { type WordsScreen, askedPlaces, refusalOf } from '../src/app/words.js'
import { ConnectionError } from '../src/vault/vault.js'
import { newPhrase } from '../src/wallet/wallet-session.js'
import { line, watched, world } from './setup.js'

async function opened() {
  const { vault } = await world()
  const wire = line(vault)
  const app = new App({ vault: wire.vault, prover: watched().prover }, () => {})
  const words = (): WordsScreen => {
    const { screen } = app.state
    if (screen.name !== 'words') throw new Error(screen.name)
    return screen
  }
  /** What a person with a good copy writes. */
  const right = () => words().asked!.map((place) => words().phrase.split(' ')[place])
  const registered = async () => (await vault.history()).log.filter((e) => e.kind === 'key').length
  return { app, wire, vault, words, right, registered }
}

describe.each(['spanish', 'english'] as const)('the %s words of a new wallet', (language) => {
  it('are checked before the vault hears of it, and open the same wallet later', async () => {
    const { app, words, right, registered, wire } = await opened()
    app.newWords(language)
    const { phrase } = words()
    expect(phraseLanguage(phrase)).toBe(language)
    await app.confirmWords(phrase.split(' ').slice(0, 3)) // nothing was asked yet
    expect(words().asked).toBeUndefined()
    app.askWords()
    expect(words().asked).toHaveLength(3)
    expect(await registered()).toBe(0)
    expect(app.address).toBeUndefined()
    const typed = right().map((word) => ` ${word.normalize('NFC').toUpperCase()} `)
    await Promise.all([app.confirmWords(typed), app.confirmWords(typed)])
    expect(app.state.screen).toEqual({ name: 'home' })
    expect(await registered()).toBe(1)
    const { address } = app
    const other = new App({ vault: wire.vault, prover: watched().prover }, () => {})
    other.openRestore()
    await other.restore(phrase)
    expect(other.address).toBe(address)
  })
})

describe('checking the words', () => {
  it('says which ones are wrong, and makes no wallet', async () => {
    const { app, words, right, registered } = await opened()
    app.newWords('spanish')
    app.askWords()
    const asked = words().asked!
    const [first, , last] = right()
    await app.confirmWords([first, 'zzz', last])
    expect(words()).toMatchObject({ asked, wrong: [asked[1]] })
    await app.confirmWords([])
    expect(words().wrong).toEqual(asked)
    expect(await registered()).toBe(0)
  })

  it('lets the person see them again, and then asks anew', async () => {
    const { app, words, right } = await opened()
    app.newWords('spanish')
    const { phrase } = words()
    app.askWords()
    const before = words()
    app.askWords() // a second tap doesn't change the question
    expect(words()).toBe(before)
    await app.confirmWords(['zzz'])
    app.showWords()
    expect(words()).toEqual({ name: 'words', phrase, language: 'spanish' })
    app.askWords()
    await app.confirmWords(right())
    expect(app.state.screen.name).toBe('home')
  })

  it('makes other words after going back to the first screen', async () => {
    const { app, words } = await opened()
    app.showWords()
    app.askWords()
    await app.confirmWords()
    expect(app.state.screen.name).toBe('start')
    app.newWords('spanish')
    const { phrase } = words()
    app.newWords('spanish')
    expect(words().phrase).toBe(phrase)
    app.start()
    app.newWords('spanish')
    expect(words().phrase).not.toBe(phrase)
  })

  it('asks for three different places, in order and at random', () => {
    const phrase = newPhrase()
    const all = Array.from({ length: 200 }, () => askedPlaces(phrase))
    for (const places of all) {
      expect(new Set(places).size).toBe(3)
      expect(places).toEqual([...places].sort((a, b) => a - b))
    }
    expect(new Set(all.flat())).toEqual(new Set(phrase.split(' ').keys()))
  })
})

describe('a wallet that could not be made', () => {
  it('keeps its words, and the next try makes that one', async () => {
    const { app, wire, words, right, registered } = await opened()
    app.newWords('spanish')
    const { phrase } = words()
    app.askWords()
    wire.offline()
    await app.confirmWords(right())
    expect(words()).toEqual({
      ...{ name: 'words', phrase, language: 'spanish', checked: true, problem: 'offline' },
    })
    app.askWords()
    expect(words().checked).toBe(true)
    wire.restore()
    await app.confirmWords()
    expect(app.state.screen.name).toBe('home')
    expect(await registered()).toBe(1)
  })

  it('is the same one when it was made and only the answer got lost', async () => {
    const { app, vault, words, right, registered } = await opened()
    app.newWords('english')
    app.askWords()
    const look = vi.spyOn(vault, 'viewingKey').mockRejectedValueOnce(new ConnectionError())
    await app.confirmWords(right())
    expect(words()).toMatchObject({ checked: true, problem: 'create' })
    expect(await registered()).toBe(1)
    await app.confirmWords()
    expect(look).toHaveBeenCalledTimes(2)
    expect(app.state.screen.name).toBe('home')
    expect(await registered()).toBe(1)
  })
})

describe('why a wallet did not come back', () => {
  it('is never worse than what is known', () => {
    expect(refusalOf(new ConnectionError(true))).toEqual({ problem: 'offline' })
    expect(refusalOf(new Error('x'))).toEqual({ problem: 'failed' })
  })
})

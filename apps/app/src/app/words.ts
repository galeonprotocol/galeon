// SPDX-License-Identifier: GPL-3.0-or-later
// The screens of the 12 words, as the app keeps them. Words live only in the state of the open
// page. None goes into an error, because errors end up in logs.
import { type Language, type PhraseProblem, WalletError, sameWord } from '@galeon/wallet-core'
import { ConnectionError } from '../vault/vault.js'
import type { Problem } from './problem.js'

/** The words of a wallet that doesn't exist yet. It is made after the person checked them. */
export interface WordsScreen {
  readonly name: 'words'
  readonly phrase: string
  /** The list the words come from. It stays the same if the person changes the app's language. */
  readonly language: Language
  /** While the person is asked for some words: their places, from 0. The others don't show. */
  readonly asked?: readonly number[]
  /** The places where the person wrote another word. */
  readonly wrong?: readonly number[]
  /** The words were right, and making the wallet failed. Trying again uses the same words. */
  readonly checked?: boolean
  readonly problem?: Problem
}

/** Why a wallet didn't come back. */
export type Refusal =
  PhraseProblem | { readonly problem: 'no wallet' | 'several wallets' | 'offline' | 'failed' }

export interface RestoreScreen {
  readonly name: 'restore'
  /** The app is looking for the wallet. */
  readonly looking?: boolean
  readonly refusal?: Refusal
}

/** How many words the person has to write again. */
const ASKED = 3

/** Random places of a phrase, in order. */
export function askedPlaces(phrase: string): readonly number[] {
  const places = phrase.split(' ').map((_, place) => place)
  const order = crypto.getRandomValues(new Uint32Array(places.length))
  return places
    .sort((a, b) => order[a] - order[b])
    .slice(0, ASKED)
    .sort((a, b) => a - b)
}

/** The asked places where the answer, in the same order, is another word. */
export function wrongPlaces(
  phrase: string,
  asked: readonly number[],
  answers: readonly string[]
): readonly number[] {
  const words = phrase.split(' ')
  return asked.filter((place, i) => !sameWord(words[place], answers[i] ?? ''))
}

export function refusalOf(err: unknown): Refusal {
  if (err instanceof ConnectionError) return { problem: 'offline' }
  const reason = err instanceof WalletError ? err.reason : ''
  return { problem: reason === 'no wallet' || reason === 'several wallets' ? reason : 'failed' }
}

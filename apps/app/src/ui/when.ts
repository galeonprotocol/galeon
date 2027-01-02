// SPDX-License-Identifier: GPL-3.0-or-later
import type { Language } from './texts/index.js'

/**
 * A time in the language of the app and the time zone of the device. If the device speaks a variety
 * of that language, such as the Spanish of Colombia, it is written that way.
 */
export function when(language: Language, seconds: bigint): string {
  const own = navigator.languages.find((tag) => tag.toLowerCase().split('-')[0] === language)
  const format = new Intl.DateTimeFormat(own ?? language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  return format.format(new Date(Number(seconds) * 1000))
}

// SPDX-License-Identifier: GPL-3.0-or-later
// The 12 words of a new wallet. The code to get paid shows only after three of them are checked.
import type { App } from '../app/app.js'
import { useUi } from './context.js'
import { Page } from './page.js'

export function Words({ app }: { readonly app: App }) {
  const t = useUi().texts.words
  return <Page {...{ look: 'task', topic: 'start', title: t.title }} back={() => app.start()} />
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Coming back to a wallet with its 12 words.
import type { App } from '../app/app.js'
import { useUi } from './context.js'
import { Page } from './page.js'

export function Restore({ app }: { readonly app: App }) {
  const t = useUi().texts.words
  return (
    <Page {...{ look: 'task', topic: 'start', title: t.restoreTitle }} back={() => app.start()} />
  )
}

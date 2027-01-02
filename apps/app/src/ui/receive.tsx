// SPDX-License-Identifier: GPL-3.0-or-later
// How this person gets paid.
import type { App } from '../app/app.js'
import { useUi } from './context.js'
import { Page } from './page.js'

export function Receive({ app }: { readonly app: App }) {
  const t = useUi().texts.receive
  return <Page {...{ look: 'task', topic: 'home', title: t.title }} back={() => app.home()} />
}

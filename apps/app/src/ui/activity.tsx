// SPDX-License-Identifier: GPL-3.0-or-later
// What came in and what went out.
import type { App } from '../app/app.js'
import { useUi } from './context.js'
import { Page } from './page.js'

export function Activity({ app }: { readonly app: App }) {
  const t = useUi().texts.activity
  return <Page {...{ look: 'task', topic: 'home', title: t.title }} back={() => app.home()} />
}

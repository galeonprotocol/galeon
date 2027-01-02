// SPDX-License-Identifier: GPL-3.0-or-later
// How this person gets paid: a code that only Galeon takes, to read, copy, share or scan.
import encodeQR from 'qr'
import { Fragment } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import type { App } from '../app/app.js'
import { useUi } from './context.js'
import { Page } from './page.js'
import { Button, Message, Text } from './parts.js'
import { canShare, copy, share } from './share.js'

/** Empty squares around the drawing, which the cameras need. */
const QUIET_ZONE = 4

/** Drawn here, so that no service learns the code. Always dark on white, as cameras expect. */
function Drawing({ text, label }: { readonly text: string; readonly label: string }) {
  const { size, path } = useMemo(() => {
    const rows = encodeQR(text, 'raw', { ecc: 'medium', border: QUIET_ZONE })
    const squares = rows.flatMap((row, y) =>
      row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))
    )
    return { size: rows.length, path: squares.join('') }
  }, [text])
  return (
    <svg class="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      <path d={path} />
    </svg>
  )
}

/**
 * The name of the network, and then fours. A tap selects all of it, and copying it by hand gives the
 * code without gaps.
 */
function Code({ text }: { readonly text: string }) {
  const name = text.slice(0, text.lastIndexOf('1') + 1)
  const groups = text.slice(name.length).match(/.{1,4}/g) ?? []
  return (
    <p class="groups" translate={false}>
      <span class="network">{name}</span>
      {groups.map((group, i) => (
        <Fragment key={i}>
          <wbr />
          <span>{group}</span>
        </Fragment>
      ))}
    </p>
  )
}

export function Receive({ app }: { readonly app: App }) {
  const t = useUi().texts.receive
  const [said, say] = useState<{ text: string; tries: number }>()
  const code = app.code ?? ''
  const tell = (text: string | undefined) =>
    say((before) => (text ? { text, tries: (before?.tries ?? 0) + 1 } : undefined))
  const copyIt = async () => tell((await copy(code)) ? t.copied : t.notCopied)
  const shareIt = async () => tell((await share(code)) ? undefined : t.notShared)
  return (
    <Page
      {...{ look: 'task', topic: 'home', title: t.title }}
      back={() => app.home()}
      actions={
        <>
          <Button half onClick={() => void copyIt()} text={t.copy} />
          {canShare() && <Button quiet half onClick={() => void shareIt()} text={t.share} />}
        </>
      }
    >
      <Text text={t.hint} />
      <div class="panel payee">
        <Drawing text={code} label={t.qr} />
        <Code text={code} />
      </div>
      <Message role="status" text={said?.text} tries={said?.tries} />
      <Text text={t.only} />
      <Text text={t.seen} />
    </Page>
  )
}

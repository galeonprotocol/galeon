// SPDX-License-Identifier: GPL-3.0-or-later
// What other people will see of the money that is about to leave, right before the button. Each
// line says in words whether it shows, with an icon, and never with colour alone.
import type { ComponentChildren } from 'preact'
import { formatAddress } from '../app/format.js'
import { useUi } from './context.js'
import { Icon } from './icons.js'
import { Phrases } from './phrases.js'

/** `deducible` doesn't show, but anyone can work it out. */
type Seen = 'public' | 'hidden' | 'deducible'

interface LineProps {
  readonly name: string
  readonly seen?: Seen
  readonly children?: ComponentChildren
}

function Line({ name, seen = 'public', children }: LineProps) {
  const t = useUi().texts.privacy
  return (
    <div class="line">
      <dt>{name}</dt>
      <dd class="seen">
        <Icon name={seen === 'hidden' ? 'hidden' : 'eye'} />
        {t[seen]}
      </dd>
      {children && <dd class="what">{children}</dd>}
    </div>
  )
}

interface PublicCardProps {
  /** What it says of where the money comes from. */
  readonly from: string
  readonly fromSeen?: Seen
  /** Before the address, when it needs saying whose it is. */
  readonly whose?: string
  readonly to: bigint
  readonly amount: bigint
  /** What that adds up to, under the lines. */
  readonly children: ComponentChildren
}

export function PublicCard(props: PublicCardProps) {
  const { from, fromSeen, whose, to, amount, children } = props
  const { texts, money } = useUi()
  const t = texts.privacy
  return (
    <section class="panel public" aria-labelledby="public-title">
      <h2 id="public-title">
        <Phrases text={t.title} />
      </h2>
      <dl>
        <Line name={t.from} seen={fromSeen}>
          <Phrases text={from} />
        </Line>
        <Line name={t.to}>
          {whose}
          <span class="full">{formatAddress(to)}</span>
        </Line>
        <Line name={t.amount}>{texts.usdc(money(amount))}</Line>
        <Line name={t.time} />
      </dl>
      {children}
    </section>
  )
}

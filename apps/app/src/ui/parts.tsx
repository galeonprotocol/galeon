// SPDX-License-Identifier: GPL-3.0-or-later
// Small pieces that several screens use.
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { formatAddress } from '../app/format.js'
import type { Problem } from '../app/problem.js'
import { useUi } from './context.js'
import { Phrases } from './phrases.js'

interface ButtonProps {
  readonly text: string
  readonly onClick: () => void
  readonly quiet?: boolean
  readonly disabled?: boolean
}

/** While it is off it keeps the focus, so that a screen reader doesn't lose its place. */
export const Button = ({ text, onClick, quiet = false, disabled = false }: ButtonProps) => (
  <button
    type="button"
    class={quiet ? 'quiet' : 'main'}
    aria-disabled={disabled}
    onClick={disabled ? undefined : onClick}
    // Holding Enter would press it again and again, also after it turns into another button.
    onKeyDown={(e) => e.key === 'Enter' && e.repeat && e.preventDefault()}
  >
    <Phrases text={text} />
  </button>
)

export const Text = ({ text, strong = false }: { text: string; strong?: boolean }) => (
  <p class={strong ? 'strong' : undefined}>
    <Phrases text={text} />
  </p>
)

interface MessageProps {
  readonly id?: string
  readonly role: 'alert' | 'status'
  readonly text: string | undefined
  /** A new number brings the same text into view again, and a screen reader says it again. */
  readonly tries?: number
}

/** Always there, so that a screen reader notices when a text appears in it. It scrolls into view. */
export function Message({ id, role, text, tries }: MessageProps) {
  const line = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    if (text) line.current?.scrollIntoView({ block: 'nearest' })
  }, [text, tries])
  return (
    <p ref={line} id={id} class="problem" role={role}>
      {text && <Phrases key={tries} text={text} />}
    </p>
  )
}

/** For the field that a problem is about. */
export const about = (problem: Problem | undefined) => ({
  'aria-invalid': !!problem,
  'aria-describedby': problem && 'problem',
})

interface AlertProps {
  readonly problem: Problem | undefined
  readonly tries?: number
}

export function Alert({ problem, tries }: AlertProps) {
  const { texts } = useUi()
  return (
    <Message id="problem" role="alert" {...{ text: problem && texts.problems[problem], tries }} />
  )
}

export function Amount({ value }: { value: bigint }) {
  const { money } = useUi()
  const written = money(value)
  return (
    <p class="amount" style={{ '--digits': written.length }}>
      {written} <small>USDC</small>
    </p>
  )
}

/** The whole address, for the last look before the money leaves: another one can end the same. */
export const WholeAddressRow = ({ name, address }: { name: string; address: bigint }) => (
  <div class="row">
    <span>{name}</span>
    <strong class="full">{formatAddress(address)}</strong>
  </div>
)

/** The start and the end of an address, with a way to see it all. */
export function AddressRow({ name, address }: { name: string; address: bigint }) {
  const { texts } = useUi()
  const [all, setAll] = useState(false)
  const full = formatAddress(address)
  return (
    <div class="row address">
      <span>{name}</span>
      {all ? (
        <strong class="full">{full}</strong>
      ) : (
        <strong>{`${full.slice(0, 6)}…${full.slice(-4)}`}</strong>
      )}
      <button type="button" class="link" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? texts.address.short : texts.address.all}
      </button>
    </div>
  )
}

export const Row = ({ name, value }: { name: string; value: string }) => (
  <div class="row">
    <span>{name}</span>
    <strong>{value}</strong>
  </div>
)

interface OptionProps {
  readonly group: string
  /** What a screen reader says, when it isn't the same as what shows. */
  readonly label?: string
  readonly checked: boolean
  readonly choose: () => void
  readonly title: string
  readonly value?: string
  readonly hint?: string
}

export const Option = ({ group, label, checked, choose, title, value, hint }: OptionProps) => (
  <label class="option">
    <input type="radio" name={group} aria-label={label} checked={checked} onChange={choose} />
    <span class="strong">
      <Phrases text={title} />
    </span>
    {value && <span class="number">{value}</span>}
    {hint && <span class="hint">{hint}</span>}
  </label>
)

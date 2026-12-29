// SPDX-License-Identifier: GPL-3.0-or-later
// The mark as an engraving: rings for the moon and the water, rows for the sails.
import { useRef } from 'preact/hooks'
import { useGlide } from './glide.js'
import { JIB, MAIN, MOON, VIEW_BOX, WATER } from './mark.js'

const PITCH = 0.42
const range = (length: number) => Array.from({ length }, (_, i) => i)

const RINGS = 28
const moon = range(RINGS).map((i) => ({
  r: 28 - (i + 0.5) * PITCH,
  // Thick at the outer edge, thin inside.
  width: PITCH * (0.2 + 0.5 * (1 - i / (RINGS - 1)) ** 1.15),
}))
const water = range(8).map((i) => 29.4 + (i + 0.5) * PITCH * 0.8)
const rows = range(88)
  .map((i) => `M0 ${((i + 35) * PITCH).toFixed(2)}h64`)
  .join('')

const Lines = () => (
  <svg viewBox={VIEW_BOX} aria-hidden="true">
    <defs>
      <clipPath id="moon">
        <path d={MOON} />
      </clipPath>
      <clipPath id="water">
        <path d={WATER} />
      </clipPath>
      <clipPath id="sails">
        <path d={MAIN + JIB} />
      </clipPath>
    </defs>
    <g fill="none" stroke="currentColor">
      <g clip-path="url(#moon)">
        {moon.map(({ r, width }) => (
          <circle key={r} cx="33.375" cy="31" r={r.toFixed(2)} stroke-width={width.toFixed(3)} />
        ))}
      </g>
      <g clip-path="url(#water)" stroke-width={PITCH * 0.34}>
        {water.map((r) => (
          <circle key={r} cx="32.63" cy="27.338" r={r.toFixed(2)} />
        ))}
      </g>
      <path clip-path="url(#sails)" d={rows} stroke-width={PITCH * 0.45} />
    </g>
  </svg>
)

/** `filled` is the share, from 0 to 1, that is solid ink. */
export function Engraving({ filled = 0 }: { filled?: number }) {
  const room = useRef<HTMLDivElement>(null)
  useGlide(room)
  return (
    <div ref={room} class="engraving" aria-hidden="true" style={{ '--filled': `${filled * 100}%` }}>
      <div>
        <Lines />
        <svg class="ink" viewBox={VIEW_BOX}>
          <path d={MOON + WATER + MAIN + JIB} fill="currentColor" />
        </svg>
      </div>
    </div>
  )
}

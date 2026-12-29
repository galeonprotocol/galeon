// SPDX-License-Identifier: GPL-3.0-or-later
// One engraving for the eye, although every screen draws its own. A new one starts where the last
// one was, with its size, colour and ink, and glides to its place together with the sky.
import type { RefObject } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

interface Place {
  readonly x: number
  readonly y: number
  readonly width: number
}
interface Look extends Place {
  readonly color: string
  readonly opacity: string
  readonly ink: string
}

/** The same as the sky's, in screens.css. */
const PACE = { duration: 900, easing: 'cubic-bezier(0.35, 0.1, 0.1, 1)' }
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const middle = ({ x, y, width, height }: DOMRect) => ({ x: x + width / 2, y: y + height / 2 })
/** Where the layout puts it. The drawing is always in the middle of its room. */
const placeOf = (room: HTMLElement, drawing: HTMLElement): Place => ({
  ...middle(room.getBoundingClientRect()),
  width: drawing.offsetWidth,
})
/** What the person sees right now, also halfway through a glide. */
function lookOf(room: HTMLElement, drawing: HTMLElement, ink: Element): Look | undefined {
  const box = drawing.getBoundingClientRect()
  if (!box.width) return undefined
  const { color } = getComputedStyle(drawing)
  const { opacity } = getComputedStyle(room)
  const { clipPath } = getComputedStyle(ink)
  return { ...middle(box), width: box.width, color, opacity, ink: clipPath }
}

const move = (drawing: HTMLElement, from: Place, to: Place) =>
  drawing.animate(
    {
      transform: [
        `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width})`,
        'none',
      ],
    },
    PACE
  )

/** What the last screen left behind. */
let last: Look | undefined

export function useGlide(ref: RefObject<HTMLElement | null>): void {
  const target = useRef<Place | undefined>(undefined)
  // A new screen: from what the last one showed.
  useLayoutEffect(() => {
    const room = ref.current!
    const drawing = room.querySelector<HTMLElement>('div')!
    const ink = room.querySelector('.ink')!
    const to = placeOf(room, drawing)
    const from = last
    if (to.width && !still()) {
      if (from) {
        move(drawing, from, to)
        drawing.animate({ color: [from.color, getComputedStyle(drawing).color] }, PACE)
        room.animate({ opacity: [from.opacity, getComputedStyle(room).opacity] }, PACE)
        ink.animate({ clipPath: [from.ink, getComputedStyle(ink).clipPath] }, PACE)
      } else room.animate({ opacity: ['0', getComputedStyle(room).opacity] }, PACE)
    }
    target.current = to
    // Another size of window isn't a move.
    const forget = () => (target.current = undefined)
    addEventListener('resize', forget)
    return () => {
      removeEventListener('resize', forget)
      last = lookOf(room, drawing, ink)
    }
  }, [])
  // The same screen with other words: from its last place, unless it is already on its way there.
  useLayoutEffect(() => {
    const room = ref.current!
    const drawing = room.querySelector<HTMLElement>('div')!
    const [before, to] = [target.current, placeOf(room, drawing)]
    target.current = to
    if (!before?.width || !to.width || still()) return
    if (Math.abs(before.y - to.y) < 1 && before.width === to.width) return
    const seen = drawing.getBoundingClientRect()
    const from = {
      x: before.x + middle(seen).x - to.x,
      y: before.y + middle(seen).y - to.y,
      width: (before.width * seen.width) / to.width,
    }
    move(drawing, from, to)
  })
}

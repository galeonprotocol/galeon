// SPDX-License-Identifier: GPL-3.0-or-later
// A phone's keyboard shrinks the page. No event says that it opened, but only then does the page
// get shorter while a field has the focus.

/** Any keyboard is taller than this, and a browser's own bar is shorter. */
const KEYBOARD = 120

/** Marks the page while the keyboard is open, for the styles, and keeps the field in sight. */
export function followKeyboard(): () => void {
  const { dataset } = document.documentElement
  let [width, full] = [innerWidth, innerHeight]
  const resized = () => {
    const field = document.activeElement
    const typing = !!field?.matches('.field input, .field textarea')
    const turned = innerWidth !== width
    // The height without a keyboard. Some keyboards open little by little, so it is kept.
    if (turned || innerHeight > full || (!typing && !dataset.keyboard)) full = innerHeight
    width = innerWidth
    const isOpen = full - innerHeight > KEYBOARD
    // The mark stays until the page grows back. Any sooner, the button would move under a tap.
    if (typing && isOpen) dataset.keyboard = 'open'
    if (!isOpen) delete dataset.keyboard
    if (typing) field?.scrollIntoView({ block: 'nearest' })
  }
  addEventListener('resize', resized)
  return () => {
    removeEventListener('resize', resized)
    delete dataset.keyboard
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// A phone's keyboard shrinks the page. No event says that it opened, but only then does the page
// get shorter while a field has the focus.

/** Any keyboard is taller than this, and a browser's own bar is shorter. */
const KEYBOARD = 120

/** Marks the page while the keyboard is open, for the styles, and keeps the field in sight. */
export function followKeyboard(): () => void {
  let height = innerHeight
  const resized = () => {
    const field = document.activeElement
    const typing = !!field?.matches('.field input, .field textarea')
    // The mark stays until the page grows back. Any sooner, the button would move under a tap.
    if (typing && height - innerHeight > KEYBOARD)
      document.documentElement.dataset.keyboard = 'open'
    if (innerHeight > height) delete document.documentElement.dataset.keyboard
    height = innerHeight
    if (typing) field?.scrollIntoView({ block: 'nearest' })
  }
  addEventListener('resize', resized)
  return () => {
    removeEventListener('resize', resized)
    delete document.documentElement.dataset.keyboard
  }
}

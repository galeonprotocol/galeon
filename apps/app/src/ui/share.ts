// SPDX-License-Identifier: GPL-3.0-or-later
// Handing a text to another app, always because the person asked. It goes to the device and nowhere
// else.

/** Whether the device has a share sheet that takes text. Many computers have none. */
export const canShare = (): boolean =>
  typeof navigator.share === 'function' && (navigator.canShare?.({ text: 'x' }) ?? true)

/** Opens the share sheet. False if it failed, and not if the person closed it. */
export async function share(text: string): Promise<boolean> {
  try {
    await navigator.share({ text })
    return true
  } catch (err) {
    return err instanceof DOMException && err.name === 'AbortError'
  }
}

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

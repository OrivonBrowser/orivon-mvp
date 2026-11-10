// What the watcher tells the overlay when it takes a cover away: whether the page's document was ready. An overlay's close carries only
// its own reasons, and the overlay is the one that knows which load the cover followed. See README.md's Design notes.
import type { ShellWindow } from '../shell/window-registry.js'

let closing: { readonly window: ShellWindow, readonly tabId: string } | undefined

/** Runs `close`, which ends the cover of `tabId` in `window`, so that the cover's close is told the page's document was ready. */
export function closeCoverForReadyPage (window: ShellWindow, tabId: string, close: () => void): void {
  closing = { window, tabId }
  try {
    close()
  } finally {
    closing = undefined
  }
}

/** Whether the close of the cover of `tabId` in `window` that is running now is the one `closeCoverForReadyPage` runs. */
export function closingForReadyPage (window: ShellWindow, tabId: string | undefined): boolean {
  return closing !== undefined && closing.window === window && closing.tabId === tabId
}

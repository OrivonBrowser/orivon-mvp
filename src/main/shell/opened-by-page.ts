// The views a page opened (`window.open`, a link that asks for a window). A popup, or the page that opened it, may cut its `opener` link while each
// still holds the other's window, so the link alone does not say which views are popups.
import type { WebContents } from 'electron'

const opened = new WeakSet<WebContents>()

/** `contents` was made for a page's open. */
export function noteOpenedByPage (contents: WebContents): void {
  opened.add(contents)
}

/** The shell takes `contents` for a view of its own (a tab parks it on a blank page): it is no page's popup any more. */
export function forgetOpenedByPage (contents: WebContents): void {
  opened.delete(contents)
}

export function wasOpenedByPage (contents: WebContents): boolean {
  return opened.has(contents)
}

// The address of the document a page holds, which a navigation still under way does not change.
import type { WebContents } from 'electron'

/** Undefined before the first document, and when the page is gone. */
export function committedUrl (contents: WebContents): string | undefined {
  try {
    const url = contents.isDestroyed() ? '' : contents.mainFrame.url
    return url === '' ? undefined : url
  } catch {
    return undefined
  }
}

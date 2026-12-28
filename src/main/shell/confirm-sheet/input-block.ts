// Keeps a tab's page from hearing the person while a confirmation is up. The cover view lies over the page and takes
// every pointer event first; this is the second layer, for the events that reach the page anyway: a key while the
// keyboard is still on it, and a pointer event a view stack did not catch. Tied to Electron: `before-input-event`
// and `before-mouse-event` of a webContents.
import type { Event, WebContents } from 'electron'

/** Drops every key and pointer event bound for `contents` until the returned function is called. */
export function blockTabInput (contents: WebContents): () => void {
  const drop = (event: Event): void => { event.preventDefault() }
  contents.on('before-input-event', drop)
  contents.on('before-mouse-event', drop)
  return () => {
    if (contents.isDestroyed()) return
    contents.removeListener('before-input-event', drop)
    contents.removeListener('before-mouse-event', drop)
  }
}

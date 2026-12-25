// The document a call came from, and when it ends. Each tab that has made a call has one live `PageDocument`; the tab's own events end it, and the
// next call finds a new one. Every call a page makes is held to its document, so what the page's leaving ends is one signal, never a timer.
import { setMaxListeners } from 'node:events'

/** One document of a tab: `signal` aborts when it is replaced, its process is gone or its tab is closed. A new document is a new object, so it can key what belongs to one page alone. */
export interface PageDocument {
  readonly signal: AbortSignal
}

/** What a tab is heard through: its `WebContents`, or a test's stand-in. */
export interface Emitter {
  on?: (event: string, listener: (...args: never[]) => void) => unknown
  removeListener?: (event: string, listener: (...args: never[]) => void) => unknown
  getURL?: () => string
  isDestroyed?: () => boolean
}

const ERR_ABORTED = -3

/**
 * Calls `replaced` each time the tab's main frame commits another document (a reload too, never a hash change or a history push), and returns what
 * stops it. `did-navigate` is not sent for the runtime's own error page: a failed load that committed one reads its address back from the tab,
 * where a stopped load, or one that left the page in place, does not.
 */
export function onDocumentReplaced (tab: Emitter, replaced: () => void): () => void {
  const failed = (_event: unknown, code: number, _description: string, url: string, isMainFrame: boolean): void => {
    if (isMainFrame && code !== ERR_ABORTED && tab.getURL?.() === url) replaced()
  }
  tab.on?.('did-navigate', replaced)
  tab.on?.('did-fail-provisional-load', failed)
  return () => {
    tab.removeListener?.('did-navigate', replaced)
    tab.removeListener?.('did-fail-provisional-load', failed)
  }
}

interface Watched {
  current: { readonly document: PageDocument, readonly end: () => void } | undefined
}

const watched = new WeakMap<object, Watched>()

function fresh (): { readonly document: PageDocument, readonly end: () => void } {
  const controller = new AbortController()
  // Every call of the page waits on this one signal.
  setMaxListeners(Infinity, controller.signal)
  return { document: { signal: controller.signal }, end: () => { controller.abort() } }
}

/** The document of `sender`, the tab that made a call, as it is now. A tab that is already closed has an ended one, and a sender that cannot be heard never ends. */
export function documentOf (sender: object): PageDocument {
  let entry = watched.get(sender)
  if (entry === undefined) {
    entry = { current: undefined }
    watched.set(sender, entry)
    follow(sender as Emitter, entry)
  }
  entry.current ??= fresh()
  const { document, end } = entry.current
  if ((sender as Emitter).isDestroyed?.() === true) end()
  return document
}

function follow (tab: Emitter, entry: Watched): void {
  if (tab.on === undefined) return
  const replaced = (): void => {
    const ended = entry.current
    entry.current = undefined
    ended?.end()
  }
  const unheard = onDocumentReplaced(tab, replaced)
  const gone = (): void => {
    replaced()
    unheard()
    tab.removeListener?.('render-process-gone', replaced)
    tab.removeListener?.('destroyed', gone)
  }
  tab.on('render-process-gone', replaced)
  tab.on('destroyed', gone)
}

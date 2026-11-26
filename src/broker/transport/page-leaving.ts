// The document a call came from, and when it ends. Each tab that has made a call has one live `PageDocument`; the tab's own events end it, and the
// next call finds a new one. Every call a page makes is held to its document, so what the page's leaving ends is one signal, never a timer.
// The tab is the key because every call is sent by the tab's top frame; see DESIGN.md for why no frame below it has a document of its own.
import { setMaxListeners } from 'node:events'

/** One document of a tab: `signal` aborts when it is replaced, its process is gone or its tab is closed. A new document is a new object, so it can key what belongs to one page alone. */
export interface PageDocument {
  readonly signal: AbortSignal
}

/** The events of a tab's `WebContents` that end its document. `did-navigate` is a main frame's commit of another document (a reload too) and is not sent for a hash change or a history push. */
type EndingEvent = 'did-navigate' | 'render-process-gone' | 'destroyed'

interface Emitter {
  on?: (event: EndingEvent, listener: () => void) => unknown
  removeListener?: (event: EndingEvent, listener: () => void) => unknown
  isDestroyed?: () => boolean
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
  const gone = (): void => {
    replaced()
    tab.removeListener?.('did-navigate', replaced)
    tab.removeListener?.('render-process-gone', replaced)
    tab.removeListener?.('destroyed', gone)
  }
  tab.on('did-navigate', replaced)
  tab.on('render-process-gone', replaced)
  tab.on('destroyed', gone)
}

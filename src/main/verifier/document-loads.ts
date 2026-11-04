// How the files of the document each tab shows were served, as the verifier said on the answer to that page load. The mount a site holds is made
// again as other tabs and pages ask, so it says nothing of a document already running; this does. Kept per tab, and forgotten when the tab starts to
// load another document. No `electron` import: a tab is used only through `on`.

import { originFromUrl } from '../../broker/policy/origin.js'
import { LOADED_UNDER_HEADER } from '../../loader/fetch/content-root.js'
import { parseLoadedUnder } from '../../protocols/resolution/loaded-under.js'
import type { LoadedUnder } from '../../protocols/resolution/loaded-under.js'

/** The two events of a tab's webContents this reads, typed as Electron emits them. */
export interface LoadingTab {
  on (event: 'did-start-navigation', listener: (details: { readonly isMainFrame: boolean, readonly isSameDocument: boolean }) => void): unknown
  on (event: 'did-navigate', listener: (event: unknown, url: string) => void): unknown
}

/** The document a tab shows: the origin it committed at, and how its files were served. */
export interface ShownDocument {
  readonly origin: string
  readonly under: LoadedUnder
}

interface Answer {
  readonly url: string
  readonly under: LoadedUnder | undefined
}

interface TabLoads {
  /** The latest answer to a main-frame request of the navigation under way. */
  pending: Answer | undefined
  shown: ShownDocument | undefined
}

/** An address without its fragment, which the request for a page never carries. */
const withoutFragment = (url: string): string => url.split('#', 1)[0] as string

export class DocumentLoads<T extends LoadingTab & object> {
  private readonly tabs = new WeakMap<T, TabLoads>()

  /** A main-frame answer of the verifier for `url`, with the word its header gave (none, when it gave none). It describes the tab's document only once that navigation commits. */
  received (tab: T, url: string, under: LoadedUnder | undefined): void {
    this.recordOf(tab).pending = { url: withoutFragment(url), under }
  }

  /** How the files of the document `tab` shows were served, or undefined when nothing the verifier said is known of it. */
  shown (tab: T): ShownDocument | undefined {
    return this.tabs.get(tab)?.shown
  }

  private recordOf (tab: T): TabLoads {
    const known = this.tabs.get(tab)
    if (known !== undefined) return known
    const own: TabLoads = { pending: undefined, shown: undefined }
    this.tabs.set(tab, own)
    // Cleared at the start of every navigation to another document, so what is shown is never taken for the page that replaces it, and a page that is
    // leaving reads as unknown: the answer of a navigation that is stopped before it commits is dropped by the next start.
    tab.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return
      own.pending = undefined
      own.shown = undefined
    })
    tab.on('did-navigate', (_event, url) => {
      const answer = own.pending
      own.pending = undefined
      const origin = originFromUrl(url)
      own.shown = answer?.under !== undefined && origin !== null && answer.url === withoutFragment(url) ? { origin, under: answer.under } : undefined
    })
    return own
  }
}

/** What `installDocumentLoadWatch` hears of an answer. */
export interface AnsweredDocument {
  readonly url: string
  readonly resourceType: string
  readonly webContentsId?: number | undefined
  readonly responseHeaders?: Readonly<Record<string, readonly string[]>> | undefined
}

/** The word of the header when it is there once and is one the verifier gives. */
function wordOf (headers: AnsweredDocument['responseHeaders']): LoadedUnder | undefined {
  if (headers === undefined) return undefined
  const values = Object.entries(headers).filter(([name]) => name.toLowerCase() === LOADED_UNDER_HEADER).flatMap(([, value]) => value)
  return values.length === 1 ? parseLoadedUnder(values[0]) : undefined
}

/** Notes, in `loads`, the answer the verifier gave to a tab's main frame; the answer to a frame's or a file's request says nothing of the document. */
export function noteDocumentAnswer<T extends LoadingTab & object> (loads: DocumentLoads<T>, details: AnsweredDocument, tabOf: (id: number) => T | undefined): void {
  if (details.resourceType !== 'mainFrame' || details.webContentsId === undefined) return
  const tab = tabOf(details.webContentsId)
  if (tab !== undefined) loads.received(tab, details.url, wordOf(details.responseHeaders))
}

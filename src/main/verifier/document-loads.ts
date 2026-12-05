// How the files of the document each tab shows were served, as the verifier said on the answers it gave. The mount a site holds is made again as
// other tabs and pages ask, so it says nothing of a document already running; this does. Kept per tab: a main-frame commit replaces it with the word
// of the answer that commit came with, and a later answer of an unprotected mount for the same origin makes it an unprotected document. A navigation that
// starts and does not commit leaves it as it was. The name router's answer for the host, as the front gave it when the main frame answered, is kept the same
// way (`answerShown`): the router forgets a decision, and the page it was made for goes on showing. No `electron` import: a tab is used only through `on`.

import { originFromUrl } from '../../broker/policy/origin.js'
import { LOADED_UNDER_HEADER } from '../../loader/fetch/content-root.js'
import type { HostAnswer } from '../../protocols/name-router.js'
import { parseLoadedUnder } from '../../protocols/resolution/loaded-under.js'
import type { LoadedUnder } from '../../protocols/resolution/loaded-under.js'

/** The three events of a tab's webContents this reads, typed as Electron emits them. */
export interface LoadingTab {
  on (event: 'did-start-navigation', listener: (details: { readonly isMainFrame: boolean, readonly isSameDocument: boolean }) => void): unknown
  on (event: 'did-navigate', listener: (event: unknown, url: string) => void): unknown
  on (event: 'destroyed', listener: () => void): unknown
}

/** The integration that served a page for a scheme it claims, by the handle the claim names it with and the name the person reads it under. */
export interface ServingIntegration {
  readonly row: string
  readonly name: string
}

/** The document a tab shows: the origin it committed at, how its files were served, and the integration that served them when one did for a claimed scheme. */
export interface ShownDocument {
  readonly origin: string
  readonly under: LoadedUnder
  readonly servedBy?: ServingIntegration
  /**
   * Whether the integration that served the document was free of the cap its rating puts on a page, asked once, when the answer that began the load arrived, and never again for this
   * document. A grant given while the document is shown is recorded `checked`, the strict record, when this is true or the integration is free of the cap at the grant (`loaded-under-origin.ts`); a rating that
   * falls afterwards never turns it into the waiver. Present only for a document of an unchecked HTTPS answer that a claimed scheme's integration served.
   */
  readonly uncappedAtLoad?: Promise<boolean>
}

interface Answer {
  readonly url: string
  readonly under: LoadedUnder | undefined
  readonly servedBy: ServingIntegration | undefined
  readonly uncappedAtLoad: Promise<boolean> | undefined
  readonly decided: HostAnswer | undefined
}

/** Whether the integration `row` is free of the cap its rating puts on the page of `origin` it serves, as its providers say now, after the wait for a verdict still arriving. Never rejects. */
export type UncappedAt = (origin: string, row: string) => Promise<boolean>

interface TabLoads {
  /** The latest answer to a main-frame request of the navigation under way. */
  pending: Answer | undefined
  shown: ShownDocument | undefined
  /** What the name router answered for the host of the document the tab shows, when its main frame was answered. */
  decided: { readonly origin: string, readonly answer: HostAnswer } | undefined
  /** The session the tab belongs to, which the count of unprotected documents is kept under. */
  readonly session: object
}

/** An address without its fragment, which the request for a page never carries. */
const withoutFragment = (url: string): string => url.split('#', 1)[0] as string

export class DocumentLoads<T extends LoadingTab & object> {
  private readonly tabs = new WeakMap<T, TabLoads>()
  /** For each session, how many of its tabs show a document of each origin that an unprotected mount served. */
  private readonly unprotected = new WeakMap<object, Map<string, number>>()

  /**
   * `sessionOf` names the session a tab belongs to: tabs of one session share the storage and the grants of an origin. `servingOf` names the integration serving the
   * address `url` of a claimed scheme at this moment, which is read as the answer arrives and kept with the document, since the scheme can be served by another row later.
   * `uncappedAt`, when given, is asked of that integration at the same moment, for an unchecked HTTPS answer, and its answer is kept with the document the same way.
   */
  constructor (
    private readonly sessionOf: (tab: T) => object,
    private readonly servingOf: (url: string) => ServingIntegration | undefined = () => undefined,
    private readonly uncappedAt?: UncappedAt
  ) {}

  /**
   * A main-frame answer for `url`, with the word the verifier's header gave (none, when it gave none) and what the name router answered for its host just then (`decided`, when
   * the host is on the integration path). It describes the tab's document only once that navigation commits.
   */
  received (tab: T, url: string, under: LoadedUnder | undefined, decided?: HostAnswer): void {
    const servedBy = under === undefined ? undefined : this.servingOf(url)
    const origin = originFromUrl(url)
    const uncappedAtLoad = under === 'unchecked-https' && servedBy !== undefined && origin !== null ? this.uncappedAt?.(origin, servedBy.row) : undefined
    this.recordOf(tab).pending = { url: withoutFragment(url), under, servedBy, uncappedAtLoad, decided }
  }

  /** A file of `origin` that an unprotected mount answered for `tab`: the document the tab shows at that origin was not wholly checked, whatever its own answer said. */
  tainted (tab: T, origin: string): void {
    const own = this.tabs.get(tab)
    if (own?.shown?.origin === origin && own.shown.under !== 'unchecked-http') this.show(own, { ...own.shown, under: 'unchecked-http' })
  }

  /** How the files of the document `tab` shows were served, or undefined when nothing the verifier said is known of it. */
  shown (tab: T): ShownDocument | undefined {
    return this.tabs.get(tab)?.shown
  }

  /** What the name router answered for the host of the document `tab` shows at `origin`, as it did when the document's main frame was answered; undefined when none was noted for that document. */
  answerShown (tab: T, origin: string): HostAnswer | undefined {
    const known = this.tabs.get(tab)?.decided
    return known?.origin === origin ? known.answer : undefined
  }

  /** Whether any live tab of `tab`'s session shows a document of `origin` that an unprotected mount served. */
  uncheckedHttpIn (tab: T, origin: string): boolean {
    return (this.unprotected.get(this.sessionOf(tab))?.get(origin) ?? 0) > 0
  }

  private show (own: TabLoads, next: ShownDocument | undefined): void {
    if (own.shown?.under === 'unchecked-http') this.count(own.session, own.shown.origin, -1)
    own.shown = next
    if (next?.under === 'unchecked-http') this.count(own.session, next.origin, 1)
  }

  private count (session: object, origin: string, by: number): void {
    const origins = this.unprotected.get(session) ?? new Map<string, number>()
    const total = (origins.get(origin) ?? 0) + by
    if (total > 0) origins.set(origin, total)
    else origins.delete(origin)
    this.unprotected.set(session, origins)
  }

  private recordOf (tab: T): TabLoads {
    const known = this.tabs.get(tab)
    if (known !== undefined) return known
    const own: TabLoads = { pending: undefined, shown: undefined, decided: undefined, session: this.sessionOf(tab) }
    this.tabs.set(tab, own)
    // Only the answers of the navigation under way can be the next document's, so a navigation to another document drops what a stopped one left. What is shown
    // stays until a commit replaces it: a link to another scheme, a download, an empty answer or a held load starts a navigation and never commits one.
    tab.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) own.pending = undefined
    })
    tab.on('did-navigate', (_event, url) => {
      const answer = own.pending
      own.pending = undefined
      const origin = originFromUrl(url)
      const committed = answer !== undefined && origin !== null && answer.url === withoutFragment(url)
      own.decided = committed && answer.decided !== undefined ? { origin, answer: answer.decided } : undefined
      this.show(own, committed && answer.under !== undefined ? { origin, under: answer.under, ...(answer.servedBy === undefined ? {} : { servedBy: answer.servedBy }), ...(answer.uncappedAtLoad === undefined ? {} : { uncappedAtLoad: answer.uncappedAtLoad }) } : undefined)
    })
    tab.on('destroyed', () => {
      own.decided = undefined
      this.show(own, undefined)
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

/**
 * Notes, in `loads`, an answer the verifier gave to a tab. The answer to the main frame is the word of the document that navigation commits. The answer to any
 * other request of the tab (a frame, a script, a fetch) says nothing of which document it is, but one an unprotected mount gave for the origin the tab shows means
 * that document runs files nothing checked. `decidedFor` says what the name router answered for the address of a main-frame answer's host.
 */
export function noteDocumentAnswer<T extends LoadingTab & object> (loads: DocumentLoads<T>, details: AnsweredDocument, tabOf: (id: number) => T | undefined, decidedFor: (url: string) => HostAnswer | undefined = () => undefined): void {
  if (details.webContentsId === undefined) return
  const tab = tabOf(details.webContentsId)
  if (tab === undefined) return
  const under = wordOf(details.responseHeaders)
  if (details.resourceType === 'mainFrame') loads.received(tab, details.url, under, decidedFor(details.url))
  else if (under === 'unchecked-http') {
    const origin = originFromUrl(details.url)
    if (origin !== null) loads.tainted(tab, origin)
  }
}

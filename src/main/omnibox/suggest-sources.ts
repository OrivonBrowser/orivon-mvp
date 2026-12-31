// Where the address bar's rows come from: the bookmarks, the history and the tabs open now, each read and scored
// here so `rank` (./suggest.ts) only has to merge. A source is given what it needs through `SuggestContext`, so
// none of it touches Electron. `LATE_SOURCES` is the only place a source that waits (on the network) may go.
import type { Bookmark } from '../browsing/bookmarks.js'
import { writtenAddress } from '../browsing/written-address.js'
import type { HistorySuggestion } from '../history/history-store.js'
import type { NameOffers } from './name-offers.js'
import {
  BOOKMARK_BONUS, MAX_NAME_ROWS, TAB_BONUS, historyBonus, isCompletablePage, matchRanges, matchTier, stripAddress
} from './suggest.js'
import type { SuggestionRow } from './suggest.js'
import { engineSuggestions } from './suggest-fetch.js'
import type { SuggestDeps } from './suggest-fetch.js'

/** The pages the history offers for the text; `limit` bounds how many. */
const HISTORY_CANDIDATES = 60
const TAB_META = 'Switch to this tab'

export interface SuggestTab {
  id: string
  title: string
  /** What the tab loaded. */
  url: string
  /** The address as the person sees it. */
  displayUrl: string
  favicon: string | null
  /** The tab the person is on: offering it would send them where they already are. */
  current: boolean
  /** The dashboard or a blank page, which has nothing to come back to. */
  blank: boolean
}

export interface SuggestContext {
  now: number
  /** A private session offers nothing from history. */
  isPrivate: boolean
  history: { suggest: (text: string, limit: number) => readonly HistorySuggestion[] }
  bookmarks: () => readonly Bookmark[]
  tabs: () => readonly SuggestTab[]
  /** The names the text can be opened as. */
  nameOffers: NameOffers
  /** What the engine's own suggestions need; absent, none are asked for. */
  suggest?: SuggestDeps
}

export type SuggestSource = (text: string, ctx: SuggestContext) => SuggestionRow[]
export type LateSource = (text: string, ctx: SuggestContext, signal: AbortSignal) => Promise<SuggestionRow[]>

/** A kept page as a row reads it: `written` when its address is one of a name written with a sign, found once for the page, since every bookmark is read at every key. */
interface KeptPage { readonly url: string, readonly title: string, readonly favicon: string | null, readonly address: string, readonly written: boolean }

function keptPage (page: { url: string, title: string, favicon: string | null }): KeptPage {
  const written = writtenAddress(page.url)
  return { url: page.url, title: page.title, favicon: page.favicon, address: written ?? stripAddress(page.url), written: written !== undefined }
}

function rowFor (kind: 'history' | 'bookmark' | 'tab', text: string, { url, title: named, favicon, address }: KeptPage, score: number): SuggestionRow {
  const title = named === '' ? address : named
  return { kind, title, address, url, favicon, match: matchRanges(text, title), addressMatch: matchRanges(text, address), score }
}

/** `matchTier` for a kept page, against what its row shows and, for a name written with a sign, against its URL too: either may be what is typed. */
const pageTier = (text: string, { title, url, address, written }: KeptPage): number =>
  Math.max(matchTier(text, title, address), written ? matchTier(text, title, stripAddress(url)) : 0)

const bookmarks: SuggestSource = (text, ctx) => {
  const rows: SuggestionRow[] = []
  for (const bookmark of ctx.bookmarks()) {
    const kept = keptPage(bookmark)
    const tier = pageTier(text, kept)
    if (tier === 0) continue
    // A page under a name written with a sign never finishes the text: Enter must not open a name because it was once visited.
    rows.push({ ...rowFor('bookmark', text, kept, tier + BOOKMARK_BONUS), completable: !kept.written })
  }
  return rows
}

const history: SuggestSource = (text, ctx) => {
  if (ctx.isPrivate) return []
  const rows: SuggestionRow[] = []
  for (const page of ctx.history.suggest(text, HISTORY_CANDIDATES)) {
    // SQLite's LIKE folds only ASCII, so a row it returned may still not match the way the text is read here.
    const kept = keptPage({ url: page.url, title: page.title, favicon: null })
    const tier = pageTier(text, kept)
    if (tier === 0) continue
    const bonus = historyBonus({ visitCount: page.visitCount, typedCount: page.typedCount, lastVisit: page.lastVisit, now: ctx.now })
    rows.push({ ...rowFor('history', text, kept, tier + bonus), completable: isCompletablePage(page) && !kept.written })
  }
  return rows
}

const tabs: SuggestSource = (text, ctx) => {
  const rows: SuggestionRow[] = []
  for (const tab of ctx.tabs()) {
    if (tab.current || tab.blank) continue
    // The address the tab shows, as history keeps it: the row then folds into that page's history row and fills the
    // bar with `ipfs://...`, not the https URL such a page is served from. A written name is only shown, so history
    // keeps its URL. Switching goes by the tab's id.
    const url = writtenAddress(tab.url) === undefined ? tab.displayUrl : tab.url
    const kept = keptPage({ url, title: tab.title, favicon: tab.favicon })
    const tier = pageTier(text, kept)
    if (tier === 0) continue
    rows.push({
      ...rowFor('tab', text, kept, tier + TAB_BONUS),
      tabId: tab.id,
      meta: TAB_META
    })
  }
  return rows
}

const names: SuggestSource = (text, ctx) => ctx.nameOffers(text).slice(0, MAX_NAME_ROWS).map((offer): SuggestionRow => (
  { kind: 'name', title: offer.title, address: '', url: offer.url, favicon: offer.icon, meta: `Open with ${offer.by}`, match: [] }
))

/** One per line; the keywords of a later source go beside them. */
export const SUGGEST_SOURCES: readonly SuggestSource[] = [
  bookmarks,
  history,
  tabs,
  names
]

/** What the person types leaves this process only through a source listed here, and only when that source's own guards hold. */
export const LATE_SOURCES: readonly LateSource[] = [
  engineSuggestions
]

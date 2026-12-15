// One tab's TabState, the record the chrome UI renders from -- read off the
// tab's record and live webContents at the moment state is pushed.
import type { WebContents } from 'electron'
import { internalPageIcon } from '../pages/internal-icons.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { BLANK_URL } from './tab-factory.js'
import { isPageOpenedPopup } from './popup-with-opener.js'
import { signalState } from './tab-signals.js'
import { pendingOf } from './signals/pending-address.js'
import { sameAddress } from './inflight-url.js'
import { previewTitle } from '../preview/preview-rules.js'
import type { TabRecord, TabState } from './tab-types.js'

/** What a TabState reads that is not on the record or the page. */
export interface TabStateEnv {
  /** The dashboard's resolved URL, to tell a still-showing dashboard tab from one that navigated away. */
  readonly dashboardUrl: string
  /** The tab shown beside `id` in a split, or null. */
  readonly partnerOf: (id: string) => string | null
}

/** `record` and `wc` are undefined for a tab already gone or whose webContents is destroyed. */
export function buildTabState (id: string, record: TabRecord | undefined, wc: WebContents | undefined, env: TabStateEnv): TabState {
  const url = wc?.getURL() ?? ''
  const state: TabState = {
    id,
    url,
    // A preview says what it is and which content it shows, whatever the page calls itself or its address is.
    displayUrl: record?.preview === undefined ? BUILTIN_ADDRESSES.displayUrl(url) : previewTitle(record.preview.cid),
    title: record?.preview === undefined ? wc?.getTitle() ?? '' : previewTitle(record.preview.cid),
    canGoBack: wc?.navigationHistory.canGoBack() ?? false,
    canGoForward: wc?.navigationHistory.canGoForward() ?? false,
    loading: wc?.isLoading() ?? false,
    // The shell's own page carries the shell's icon for it, whatever the page declares.
    favicon: record?.internalPage != null ? internalPageIcon(record.internalPage) : record?.favicon ?? null,
    // The dashboard's tab is the new tab from the moment it exists: its page has no address until the dashboard commits, and the chrome draws the tab (and the tunnel button on it) before that.
    isNewTab: url === BLANK_URL || (record?.isDashboardTab === true && (url === '' || url === (record.dashboardUrl ?? env.dashboardUrl))),
    splitWith: env.partnerOf(id),
    isInternal: record?.internalPage != null || record?.preview !== undefined,
    ...(record?.preview === undefined ? {} : { preview: { short: record.preview.short } }),
    connection: 'none',
    pinned: record?.pinned ?? false,
    muted: record?.muted ?? false,
    audible: false,
    crashed: record?.crashed ?? null,
    // Only the dashboard's tab is a new tab to the tunnel button: any other blank page may be a popup its opener writes into, in any session. A popup is that too until its first page commits, when its address reads empty.
    ...((url === BLANK_URL && record?.isDashboardTab === false) || (url === '' && isPageOpenedPopup(record, wc)) ? { blankPage: true } : {}),
    ...(record?.tunnelChoice === undefined ? {} : { tunnelChoice: record.tunnelChoice }),
    ...(record === undefined ? {} : signalState(record, wc))
  }
  const shown = typedSearchShown(state, record, wc)
  // The pages the tab's view does not hold are still Back and Forward (tab-outer-history.ts).
  const outer = record?.outer
  if (outer === undefined) return shown
  return { ...shown, canGoBack: shown.canGoBack || outer.back.length > 0, canGoForward: shown.canGoForward || outer.forward.length > 0 }
}

/**
 * While a search the person typed loads, the bar and the tab's title name the address it goes to, in place of the page the tab still holds, which stays on screen until the search commits. `url` stays that page's own, and
 * nothing of the address is checked yet: the state says the address is pending, no connection mark is made for it, and the chrome and the commands that act on a site (`addressIsPending`, [`tab-address.ts`](tab-address.ts)) treat the tab as showing none.
 * Only while the search's own navigation is the one in flight: a load of the page being left (a frame of it, a stop) is not the search, and the address of a search that ended is never shown again.
 */
function typedSearchShown (state: TabState, record: TabRecord | undefined, wc: WebContents | undefined): TabState {
  const search = record?.typedSearch
  const loadsSearch = search !== undefined && record?.inflightUrl !== undefined && sameAddress(record.inflightUrl, search) && wc?.isLoading() === true
  const typed = loadsSearch ? pendingOf(search) : undefined
  if (typed === undefined) return state
  return { ...state, displayUrl: BUILTIN_ADDRESSES.displayUrl(typed.url), title: typed.host, isNewTab: false, connection: 'none', addressPending: true }
}

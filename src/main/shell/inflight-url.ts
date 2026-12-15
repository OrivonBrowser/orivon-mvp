import type { WebContents } from 'electron'
import type { TabRecord } from './tab-types.js'

/** Whether two addresses are one, as `new URL` writes them. */
export function sameAddress (a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b).href
  } catch {
    return a === b
  }
}

/** Ends the address a typed search is loading (`TabRecord.typedSearch`) when `address` is a load of another page taking the tab's place. */
export function endTypedSearchUnless (record: Pick<TabRecord, 'typedSearch'>, address: string): void {
  if (record.typedSearch !== undefined && !sameAddress(record.typedSearch, address)) delete record.typedSearch
}

/** Keeps `record.inflightUrl` at the address the main frame is loading and has not yet committed. A reload during
 * that load restarts it (tab-navigation.ts's reloadTab), and `wc.reload()` alone would reload the page already shown.
 * `record.inflightTarget` follows the same load through its redirects, so it names the website the tab is about to show.
 * `shown` is false while the view is swapped out or parked, whose navigations are not the tab's: not their start, their
 * redirects nor their end, since a parked view's own about:blank commit comes after the view in front has started loading.
 *
 * Only the navigation's own end clears it: a commit, a stop, or a failure at one of its addresses (the first, or
 * where a redirect led). `did-finish-load` is no end, since the page being left fires it for its own onload while
 * the new navigation is still pending; and a failure at another address belongs to the navigation this one
 * replaced. A navigation cancelled before it commits (`will-navigate`, a download) reports its abort as a
 * provisional failure. `record.typedSearch` (the address a typed search is loading, shown in the bar meanwhile) ends with it, and
 * with a same-document load of its address, which commits at once and ends in no event of its own. */
export function trackInflightUrl (wc: WebContents, record: Pick<TabRecord, 'inflightUrl' | 'inflightTarget' | 'typedSearch'>, shown: () => boolean): void {
  const addresses = new Set<string>()
  /** `keepTyped`: the end is not one of a navigation that began, so the typed search that has yet to start stays. */
  const clear = (keepTyped = false): void => {
    addresses.clear()
    if (!shown()) return
    delete record.inflightUrl
    delete record.inflightTarget
    if (!keepTyped) delete record.typedSearch
  }
  wc.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || !shown()) return
    if (details.isSameDocument) {
      if (record.typedSearch !== undefined && sameAddress(record.typedSearch, details.url)) delete record.typedSearch
      return
    }
    addresses.clear()
    addresses.add(details.url)
    record.inflightUrl = details.url
    record.inflightTarget = details.url
    // Another navigation took the tab's place before the typed search began: its address is no longer the one coming.
    endTypedSearchUnless(record, details.url)
  })
  wc.on('did-redirect-navigation', (details) => {
    if (!details.isMainFrame || !shown() || record.inflightUrl === undefined) return
    addresses.add(details.url)
    record.inflightTarget = details.url
  })
  wc.on('did-navigate', () => { clear() })
  // A view that has only loaded its blank page stops loading before the search typed into it starts.
  wc.on('did-stop-loading', () => { clear(record.inflightUrl === undefined) })
  const failed = (_event: unknown, _code: number, _description: string, url: string, isMainFrame: boolean): void => {
    if (isMainFrame && addresses.has(url)) clear()
  }
  wc.on('did-fail-provisional-load', failed)
  wc.on('did-fail-load', failed)
}

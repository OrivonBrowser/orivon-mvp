// The address of a tab as text that leaves the address bar: shared, encoded in a code, made a shortcut to.
import type { TabState } from './tab-types.js'

/** Whether address text names a scheme. A top-level-domain name nothing was learned for is shown bare (`vitalik.eth/blog`), which is no address another program can open. */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/** Whether the bar names an address the tab is still loading while the page it is leaving stays on screen (`TabState.addressPending`). The tab's `url`, `title` and marks are that page's, so nothing that acts on a site (a bookmark, a link to share, a code, a list of the pages open) may take them for the named address's: it acts on nothing until the load commits. */
export function addressIsPending (tab: Pick<TabState, 'addressPending'>): boolean {
  return tab.addressPending === true
}

/** The address of `tab` to hand on: what the bar shows when that names a scheme, else the tab's own URL, which is the name's own `https` address. */
export function handOnAddress (tab: Pick<TabState, 'displayUrl' | 'url'>): string {
  return tab.displayUrl === '' || HAS_SCHEME.test(tab.displayUrl) ? tab.displayUrl : tab.url
}

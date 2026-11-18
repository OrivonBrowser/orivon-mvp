// The address of a tab as text that leaves the address bar: shared, encoded in a code, made a shortcut to.
import type { TabState } from './tab-types.js'

/** Whether address text names a scheme. A top-level-domain name nothing was learned for is shown bare (`vitalik.eth/blog`), which is no address another program can open. */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i

/** The address of `tab` to hand on: what the bar shows when that names a scheme, else the tab's own URL, which is the name's own `https` address. */
export function handOnAddress (tab: Pick<TabState, 'displayUrl' | 'url'>): string {
  return tab.displayUrl === '' || HAS_SCHEME.test(tab.displayUrl) ? tab.displayUrl : tab.url
}

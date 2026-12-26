// What a page may be shared as: the address the person sees in the address bar, for a page that has one. The
// address comes from the tab's own state in main, never from anything a page hands in.
import { sanitizeDirectUrl } from '../browsing/omnibox.js'
import { addressIsPending, handOnAddress } from '../shell/tab-address.js'
import type { TabState } from '../shell/tab-types.js'
import { oneLine } from './one-line.js'
import { webLinkDiffering } from './web-link.js'

type Shareable = Pick<TabState, 'isNewTab' | 'isInternal' | 'displayUrl' | 'url' | 'blankPage' | 'addressPending'>

/** The address to share for `tab`, or undefined for one that has none worth sharing: the new-tab page, the shell's own
 * pages, a bar that names an address still loading (the page the tab holds is not that address's), and any scheme the address bar would not load (an extension's page, `file:`, `view-source:`). */
export function shareAddressFor (tab: Shareable | undefined): string | undefined {
  if (tab === undefined || tab.isNewTab || tab.isInternal || tab.blankPage === true || tab.displayUrl === '' || addressIsPending(tab)) return undefined
  // Only the verdict is used: for a protocol's address the validator answers with the https URL serving it, and
  // what the person copies is the address they see, or the tab's own URL for a name the bar shows with no scheme.
  const address = handOnAddress(tab)
  return sanitizeDirectUrl(address) === null ? undefined : address
}

/** The https address any browser opens for `tab`, when it is not the address the tab already shows: a `.eth` name or an IPFS or IPNS content address. Undefined otherwise. */
export function webLinkForTab (tab: Shareable | undefined): string | undefined {
  const address = shareAddressFor(tab)
  return address === undefined ? undefined : webLinkDiffering(address)
}

/** A subject longer than this is cut: a mail program shows a line, and a page's title is not bounded. */
export const MAX_SUBJECT = 200

/** `title` as one line of plain text: a line break would end the subject header and start another. */
export function subjectFrom (title: string, address: string): string {
  const line = oneLine(title)
  return Array.from(line === '' ? address : line).slice(0, MAX_SUBJECT).join('')
}

/** The `mailto:` address that opens a new message about the page. Both parts are percent-encoded, so neither can
 * add a recipient, a header or a second parameter. */
export function mailtoFor (title: string, address: string): string {
  return `mailto:?subject=${encodeURIComponent(subjectFrom(title, address))}&body=${encodeURIComponent(address)}`
}

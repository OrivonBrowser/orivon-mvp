// The two places a tab's own handling of an address needs to know the scope of a scheme a site serves for the pages it opens: a link in a page of that
// site opens beside the site's tab, in the scope, and a tab a page of a scope opens joins it. Tied to Electron through the contents it is given.
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { sitePopups } from '../site-settings/site-popups.js'
import { protocolScopes } from '../verifier/protocol-scopes-store.js'
import { pageOpenedTabs } from './popups.js'

/** Asked once the scope serves the address: what counts the tab then made, or undefined when the page may open none now. */
type Admit = () => ((opened: unknown) => void) | undefined

type OpenScoped = (url: string, from: { readonly tab: WebContents, readonly origin: string, readonly admit: Admit }) => boolean

let openScoped: OpenScoped | undefined

/** Lets a link a page of a scope's site follows open in the scope; published once the integrations exist, and until then no link does. */
export function configureScopedLinks (open: OpenScoped): void {
  openScoped = open
}

/** The rules of a window a page opens: the pop-up blocker, and the share of open tabs that nobody's press led to. */
function admitOpen (tab: WebContents, origin: string, url: string): ReturnType<Admit> {
  const byPerson = sitePopups.personInput(tab)
  if (sitePopups.check(tab, tab.getURL(), url)) return undefined
  if (byPerson) {
    sitePopups.spendInput(tab)
    return () => {}
  }
  if (!pageOpenedTabs.room(origin)) {
    pageOpenedTabs.refused(origin)
    return undefined
  }
  return (opened) => { pageOpenedTabs.hold(origin, opened as WebContents) }
}

/** A link to `url` from the page in `tab`: true when its site's scope serves the address, which opens beside (or is refused), so the site's own tab never leaves the site. */
export function openScopedLink (tab: WebContents, url: string): boolean {
  const origin = originFromUrl(tab.getURL())
  return origin !== null && openScoped?.(url, { tab, origin, admit: () => admitOpen(tab, origin, url) }) === true
}

/** `opened` is the tab a page in `opener` opened to load `url`: it joins the scope of the opener, or of the opener's site, when that scope serves the address. */
export function joinScope (opener: WebContents, opened: WebContents | undefined, url: string): void {
  if (opened !== undefined) protocolScopes.opened(opener.id, originFromUrl(opener.getURL()), opened.id, url)
}

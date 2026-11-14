// The two places a tab's own handling of an address needs to know the scope of a scheme a site serves for the pages it opens: a link in a page of that
// site opens beside the site's tab, in the scope, and a tab a page of a scope opens joins it. Tied to Electron through the contents it is given.
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { protocolScopes } from '../verifier/protocol-scopes-store.js'

type OpenScoped = (url: string, from: { readonly tab: WebContents, readonly origin: string }) => boolean

let openScoped: OpenScoped | undefined

/** Lets a link a page of a scope's site follows open in the scope; published once the integrations exist, and until then no link does. */
export function configureScopedLinks (open: OpenScoped): void {
  openScoped = open
}

/** A link to `url` from the page in `tab`: true when its site's scope serves the address and it was opened beside, so the site's own tab never leaves the site. */
export function openScopedLink (tab: WebContents, url: string): boolean {
  const origin = originFromUrl(tab.getURL())
  return origin !== null && openScoped?.(url, { tab, origin }) === true
}

/** `opened` is the tab a page in `opener` opened to load `url`: it joins the scope of the opener, or of the opener's site, when that scope serves the address. */
export function joinScope (opener: WebContents, opened: WebContents | undefined, url: string): void {
  if (opened !== undefined) protocolScopes.opened(opener.id, originFromUrl(opener.getURL()), opened.id, url)
}

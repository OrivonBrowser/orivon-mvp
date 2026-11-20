// Registered in `./shell-installers.ts`. Tied to Electron through the sessions' web requests. Keeps the `Referrer-Policy` header of the documents a tab has
// loaded, which no DOM property of the page shows, so that a navigation the shell re-issues in another session
// follows the policy the document was served with, and the `Referer` header each document's request carried, so that a
// page the shell loads again in another view is sent what its first load was (./navigation-referrer.ts).
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { forEachWebsiteSession } from '../sessions/website-sessions.js'
import { referrerAlreadySent } from './navigation-referrer.js'
import type { NavigationReferrer } from './navigation-referrer.js'
import type { ShellInstaller } from './shell-installers.js'

/** Documents remembered per tab: a tab walks back through history to a page it loaded earlier, and its response is not seen again. */
const MAX_DOCUMENTS = 32

const WEB = ['http://*/*', 'https://*/*']
const WEB_ADDRESS = (url: string): boolean => url.startsWith('http://') || url.startsWith('https://')

/** Document address (without its fragment) to the header's value, empty when the response had none. */
const recorded = new WeakMap<WebContents, Map<string, string>>()
/** Document address (without its fragment) to the `Referer` its latest request carried, empty when it carried none. */
const sentReferers = new WeakMap<WebContents, Map<string, string>>()

const documentKey = (url: string): string => url.split('#')[0] ?? url

/** Sets `url`'s entry as the newest of `documents`, the oldest leaving when there are more than a tab remembers. */
function remember (documents: Map<string, string>, url: string, value: string): void {
  documents.delete(documentKey(url))
  documents.set(documentKey(url), value)
  for (const oldest of documents.keys()) {
    if (documents.size <= MAX_DOCUMENTS) break
    documents.delete(oldest)
  }
}

function tableOf (table: WeakMap<WebContents, Map<string, string>>, contents: WebContents): Map<string, string> {
  let documents = table.get(contents)
  if (documents === undefined) table.set(contents, documents = new Map())
  return documents
}

/** Remembers the `Referrer-Policy` of the main-frame response at `url` in `contents`. */
export function noteDocumentResponse (contents: WebContents, url: string, headers: Record<string, string[]> | undefined): void {
  const found = Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() === 'referrer-policy').flatMap(([, values]) => values)
  remember(tableOf(recorded, contents), url, found.join(','))
}

/** Remembers the `Referer` the main-frame request for `url` in `contents` carried, as it was sent: after the policy of the page that made it, and after every handler that may change a header. A request that carried none replaces an earlier one's. */
export function noteDocumentRequest (contents: WebContents, url: string, headers: Record<string, string> | undefined): void {
  const found = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === 'referer')
  remember(tableOf(sentReferers, contents), url, found?.[1] ?? '')
}

/**
 * The referrer to load the document at `url` in another view with, which is the one its request here carried, and the record of it is
 * kept no longer: a later commit of the same address that sent no request (a page the cache answered) must not be given this one's.
 * Undefined to send none: the request sent none, was not seen (a page a service worker answered, or one loaded before this watch ran),
 * or carried no web address.
 */
export function takeReferrerOfRequest (contents: WebContents, url: string): NavigationReferrer | undefined {
  const documents = sentReferers.get(contents)
  const sent = documents?.get(documentKey(url))
  documents?.delete(documentKey(url))
  return sent === undefined || sent === '' ? undefined : referrerAlreadySent(sent, url)
}

/** The referrer the document each tab shows was loaded with, for the loads that show the same document again in another view. */
const shown = new WeakMap<WebContents, { readonly key: string, readonly referrer: NavigationReferrer | undefined }>()

/** The main frame of `contents` committed `url`: takes the referrer its request carried (`takeReferrerOfRequest`) and keeps it as the shown document's. */
export function noteCommittedReferrer (contents: WebContents, url: string): NavigationReferrer | undefined {
  const referrer = takeReferrerOfRequest(contents, url)
  shown.set(contents, { key: documentKey(url), referrer })
  return referrer
}

/** The referrer the document `contents` shows was loaded with, when it is the document at `url`: loading that same address again, as a reload would, is sent it. Undefined for any other address. */
export function referrerOfShownDocument (contents: WebContents, url: string): NavigationReferrer | undefined {
  const known = shown.get(contents)
  return known?.key === documentKey(url) ? known.referrer : undefined
}

/**
 * The `Referrer-Policy` the document that `contents` loaded at `documentUrl` came with (empty when it had none), or undefined
 * when its response was not seen: a page a service worker answered, or one loaded before this watch ran. A document Orivon's own
 * handler answers (an installed app, a verified name) carries none by construction.
 */
export function referrerPolicyHeaderOf (contents: WebContents, documentUrl: string): string | undefined {
  const known = recorded.get(contents)?.get(documentKey(documentUrl))
  if (known !== undefined) return known
  const origin = originFromUrl(documentUrl)
  return origin !== null && isOriginServedFromCacheSync(origin) ? '' : undefined
}

export const installReferrerPolicyWatch: ShellInstaller = {
  name: 'referrer-policy-watch',
  install: () => {
    forEachWebsiteSession((target) => {
      webRequestOwnerFor(target).onResponseStarted({ urls: WEB, types: ['mainFrame'] }, WEB_ADDRESS, (details) => {
        if (details.resourceType === 'mainFrame' && details.webContents !== undefined) noteDocumentResponse(details.webContents, details.url, details.responseHeaders)
      })
      webRequestOwnerFor(target).onSendHeaders({ urls: WEB, types: ['mainFrame'] }, WEB_ADDRESS, (details) => {
        if (details.resourceType === 'mainFrame' && details.webContents !== undefined) noteDocumentRequest(details.webContents, details.url, details.requestHeaders)
      })
    })
  }
}

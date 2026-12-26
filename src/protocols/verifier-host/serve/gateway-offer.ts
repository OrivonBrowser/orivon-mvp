// The two halves of the error page's button that loads a site through a source set to Ask, once, that decide something: whether a
// failure offers it (for which row, and with which link), and what following the link does. The server writes the responses; the yes
// itself is `../gateway-consent.ts`'s.

import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { VERIFIER_PAGE_HEADER } from '../../../loader/fetch/content-root.js'
import { ResolutionError, SourceOffered } from '../../resolution/records.js'
import { CONSENT_PATH } from '../gateway-consent.js'
import type { SourceConsent } from '../gateway-consent.js'
import type { SourceOffer, VerifierPage } from './error-pages.js'

/** The only paths of a served name that are the host's own, not the site's. */
const OWN_PREFIX = '/.orivon/'

/** A path on the same name, as the link carries it back: never another host, never the host's own paths. */
export function returnPathOf (target: string | null): string {
  // A backslash reads as a slash in a Location, so `/\evil` would name another host.
  if (target === null || !/^\/[^\\\x00-\x1f]*$/.test(target) || target.startsWith('//') || target.startsWith(OWN_PREFIX)) return '/'
  return target
}

/** A page load the person started in a tab (its document), not a frame's or a file's, and not one the browser makes ahead of time (a prefetch or a prerender carries `Sec-Purpose`). */
export function isDocumentLoad (req: IncomingMessage): boolean {
  return req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document' && req.headers['sec-purpose'] === undefined
}

const CONSENT_PAGE: VerifierPage = 'consent'

/**
 * The person followed the error page's button: the site this request is for is loaded through the row the link names, this once, and the
 * page is sent back to where it was. Only the token the error page was given for that row says yes, and only a navigation the person started (a click or
 * a key on the link: the browser marks it `Sec-Fetch-User`) can follow it, so a script on any page cannot follow it for them.
 * `fromBrowser` false (another program on this computer wrote those headers) refuses it too.
 */
export function answerConsent (consent: SourceConsent, headers: IncomingHttpHeaders, url: URL, partition: string | undefined, res: ServerResponse, csp: string, fromBrowser = true): void {
  if (!fromBrowser || headers['sec-fetch-mode'] !== 'navigate' || headers['sec-fetch-user'] !== '?1' || !consent.grant(partition, url.searchParams.get('source') ?? '', url.searchParams.get('token'))) {
    res.writeHead(403, { 'content-type': 'text/plain', 'cache-control': 'no-store', [VERIFIER_PAGE_HEADER]: CONSENT_PAGE }).end('this is not the page that asks')
    return
  }
  res.writeHead(303, { location: returnPathOf(url.searchParams.get('to')), 'cache-control': 'no-store', 'content-security-policy': csp, [VERIFIER_PAGE_HEADER]: CONSENT_PAGE }).end()
}

/**
 * The page with the offer carries the yes's token, so it is read by no other page: a window of the site's own that shows it
 * is cut off from the one that opened it (`Cross-Origin-Opener-Policy`).
 */
export const offerHeaders = (offer: SourceOffer | undefined): Record<string, string> => offer === undefined ? {} : { 'cross-origin-opener-policy': 'noopener-allow-popups' }

/**
 * The error page's offer of a source, for a failure that "could not get it": the walk stopped at a row set to Ask (a `SourceOffered`), or the row that served
 * the site could not give its page (`unavailable`) and the person's order asks about another row for the same content (`askAfter`). Only for a page
 * the person is looking at: a script's fetch or a frame of the same origin could read the token.
 */
export function gatewayOffer (consent: SourceConsent, headers: IncomingHttpHeaders, url: URL, partition: string | undefined, error: unknown, askAfter: string | undefined, tunnelled: boolean): SourceOffer | undefined {
  const row = error instanceof SourceOffered ? error.row : error instanceof ResolutionError && error.failure === 'unavailable' ? askAfter : undefined
  if (row === undefined || partition === undefined || headers['sec-fetch-dest'] !== 'document') return undefined
  const query = new URLSearchParams({ source: row, token: consent.tokenFor(partition, row), to: `${url.pathname}${url.search}` })
  return { row, href: `${CONSENT_PATH}?${query.toString()}`, tunnelled, ...(error instanceof SourceOffered && error.server !== undefined && { server: error.server }) }
}

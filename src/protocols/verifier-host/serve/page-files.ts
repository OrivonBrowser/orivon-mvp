// Which requests belong to a page: the ones that open it (a navigation, a page the person asked to open), and its own files, which are counted on the load of the document that asked for them.

import type { IncomingMessage } from 'node:http'
import { NAVIGATION_HEADER } from '../../../loader/fetch/content-root.js'
import { isDocumentLoad } from './gateway-offer.js'

/**
 * A file the page asked for by itself (a script, a style, a module, a font, a frame, an image): a request the browser marked as made by a page, in
 * the page's own origin, that is neither a document load nor a prefetch. The shell's own reads carry no fetch metadata, or `none`; a page of another
 * origin that embeds this one is in its own partition.
 */
export function isPageFile (req: IncomingMessage, host: string, partition: string | undefined): partition is string {
  const site = req.headers['sec-fetch-site']
  return typeof site === 'string' && site !== 'none' && partition === `https://${host}` && req.headers['sec-purpose'] === undefined && !isDocumentLoad(req)
}

/**
 * A navigation (typed, a reload, a click on a link or on Try again, a frame's own load), as the browser marks a
 * document load. A subresource is not one: it keeps a remembered failure, so a failed page's own requests do not
 * each start the mount again. A mount already running is joined, so a page of frames starts no more than one.
 */
export function isNavigation (req: IncomingMessage): boolean {
  const dest = req.headers['sec-fetch-dest']
  return req.headers['sec-fetch-mode'] === 'navigate' && (dest === 'document' || dest === 'iframe' || dest === 'frame')
}

/**
 * A page the person asked to open: a navigation of a tab's document the browser marked, or the request an app's loader makes for
 * it and marks itself. A frame of the page is not one: a page puts its own site in a frame as often as it likes.
 */
export function asksForPage (req: IncomingMessage): boolean {
  return (isNavigation(req) && req.headers['sec-fetch-dest'] === 'document') || req.headers[NAVIGATION_HEADER] === '1'
}

/** Whether the request is a page load, as `Sites.get` takes it: a document the browser loads in a tab, or (`'app'`) the document of an app served live, which the shell reads for the page the person opened. */
export function opensPage (req: IncomingMessage): boolean | 'app' {
  return req.headers[NAVIGATION_HEADER] === '1' ? 'app' : isDocumentLoad(req)
}

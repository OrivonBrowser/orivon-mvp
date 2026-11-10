// Which requests are a page's own files: the ones counted on the load of the document that asked for them.

import type { IncomingMessage } from 'node:http'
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

// The requests this server answers without reading a file, and when it answers them: no sooner than it would answer a file. A front's
// question about a name is answered from any page's walk, so a refusal sent at once would say whether a walk of the name was already
// done, and with it which names the person opened. The mount is the asking page's own, so it walks for that page.

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { FetchRoute } from '../protocol.js'
import type { LoadChoice } from './load-choice-of.js'
import type { ServedSites } from './sites.js'

/** The answer to a request this server does not serve whatever the site holds; undefined for one it reads a file for. `url` is the path read from it. */
export function refusalOf (req: IncomingMessage, url: URL | undefined): { readonly status: number, readonly headers: Record<string, string>, readonly text: string } | undefined {
  const plain = { 'content-type': 'text/plain' }
  if (req.method !== 'GET' && req.method !== 'HEAD') return { status: 405, headers: { ...plain, allow: 'GET, HEAD' }, text: 'only GET and HEAD' }
  // A protocol switch is never taken, so a page cannot open a socket to a name, and it is never carried on to a record's server, which the host asks with none of the page's headers.
  if (req.headers.upgrade !== undefined) return { status: 400, headers: { ...plain, connection: 'close' }, text: 'this server does not switch protocols' }
  return url === undefined ? { status: 400, headers: plain, text: 'not a path this server serves' } : undefined
}

/** Ends once `partition`'s mount of `host` has ended, however it ended; an answer made for no request is not waited for. */
export async function mountedFirst (sites: ServedSites, host: string, partition: string | undefined, route: FetchRoute, choice: LoadChoice, res: ServerResponse): Promise<void> {
  const left = new AbortController()
  res.once('close', () => { left.abort(new Error('the client went away')) })
  await sites.get(host, partition, route, false, false, choice, undefined, left.signal).then(() => {}, () => {})
}

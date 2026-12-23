// Where a site's own redirect sends a request.

import type { ServerResponse } from 'node:http'
import type { ProtocolRegistry } from '../../registry.js'

/**
 * A site's own redirect: the request's query goes with it, the person's values over the rule's (the specification's
 * precedence). An `ipfs:` or `ipns:` destination is sent to the address this server redirects from, since a
 * redirect cannot hand a navigation to another scheme.
 */
export function siteRedirect (registry: ProtocolRegistry, res: ServerResponse, status: number, location: string, asked: URLSearchParams, csp: string): void {
  const relative = location.startsWith('/')
  const to = new URL(location, 'https://site.invalid')
  for (const key of new Set(asked.keys())) {
    to.searchParams.delete(key)
    for (const value of asked.getAll(key)) to.searchParams.append(key, value)
  }
  const scheme = to.protocol.slice(0, -1)
  let target = relative ? `${to.pathname}${to.search}${to.hash}` : to.href
  if ((scheme === 'ipfs' || scheme === 'ipns') && registry.addresses.schemeEndpoint(`${scheme}.orivon`) !== undefined) {
    target = `https://${scheme}.orivon/${to.host}${to.pathname}${to.search}${to.hash}`
  }
  res.writeHead(status, { location: target, 'cache-control': 'no-cache', 'content-security-policy': csp }).end()
}

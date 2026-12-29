// The address bar's question for a name typed with no scheme: is this one no public DNS serves and no integration answers? Such a name is answered by whoever resolves it (a proxy, a
// tunnel, the local network) and few sites there hold a public certificate, so the bar opens it over http; a site that serves https redirects there itself. A name under a domain
// found for a proxy is one, and so is any other name under a top-level domain the root zone does not hold that the name router puts on the engine path. The router is read, never
// a list of domains: a name an integration answers is on its other path, and the verifier serves it over https. Tied to Electron through the record and the router it reads.

import { domainToASCII } from 'node:url'
import { NAME_ROUTER, topLevelDomainOf } from '../../protocols/name-router.js'
import type { NameRouter } from '../../protocols/name-router.js'
import { rootZoneHolds } from '../../protocols/reserved-names.js'
import { isFoundHost } from './tunnel-domains-subsystem.js'

/** What the question reads: the record of found domains, and the router that says which path a name takes. */
export interface OutsideDnsReads {
  readonly isFound: (host: string) => boolean
  readonly router: Pick<NameRouter, 'hasTable' | 'pathOf'>
}

/**
 * Whether `host` (a name typed in the address bar, any case, a trailing dot or an internationalised label included) is under a found domain, or under a top-level domain
 * the root zone does not hold that is on the engine path. An address and a single label are not names under a domain. Before the router holds a table every name reads as the
 * engine's, which says nothing yet, so none that is not found counts.
 */
export function isOutsideDns (reads: OutsideDnsReads, host: string): boolean {
  if (reads.isFound(host)) return true
  if (!reads.router.hasTable()) return false
  const ascii = domainToASCII(host)
  const domain = ascii === '' ? undefined : topLevelDomainOf(ascii)
  return domain !== undefined && !rootZoneHolds(domain) && reads.router.pathOf(ascii) === 'engine'
}

/** `isOutsideDns` over the browser's record and router: the one the address bar asks, composed once. */
export function isNameOutsideDns (host: string): boolean {
  return isOutsideDns({ isFound: isFoundHost, router: NAME_ROUTER }, host)
}

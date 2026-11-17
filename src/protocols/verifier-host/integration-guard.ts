// The host's own lookups and requests, kept off every name on the integration path unless a front decides it: such a name is dialled by main's fronts,
// which judge its addresses, so a lookup here would show this computer's DNS the name and answer with an address no front checked. A request of `net` has
// no session and so no web-request hook, and leaves by whatever setting carries this process's requests: where that is a front of Orivon's (the tunnel's,
// the bridge, the name front the composed script names) the front decides the name as it does for a page, and where it is the computer's own setting the
// name is refused before the request leaves (`requests-road.ts`). The table is the one main sends (`live-name-paths.ts`); until main has sent one, no host
// is on the path, as the host's other readers see it. A name under a domain found for a proxy is refused the same way on every road: the host has no tab route, so
// it carries no found name, and its own setting would send it to whatever carries the host's requests, which is not the proxy the domain was found for.

import type { WebFetch } from '../gateways/allowlisted-fetch.js'
import { refuseIntegrationHost, withoutIntegrationHosts } from '../integration-path-host.js'
import { foldStops, foundDomainIn, pathInSets } from '../name-router.js'
import { foundNameWords } from './found-names.js'
import type { LiveNamePaths } from './live-name-paths.js'
import type { RequestsRoad } from './requests-road.js'

/** A lookup of a name: the addresses it has. */
export type NameLookup = (name: string) => Promise<readonly string[]>

export interface HostResolvers {
  /** The host's lookup for the names it fetches (a gateway, a name service). */
  readonly resolveHost: NameLookup
  /** The lookup for what the person asked to run outside the tunnel. */
  readonly resolveOutside: NameLookup
}

/** Throws for a host under a domain the live paths hold as found for a proxy, whatever its state, before anything is asked or sent. */
function refuseFoundHost (paths: LiveNamePaths, host: string): void {
  const found = foundDomainIn(paths.current().found, host)
  if (found !== undefined) throw new Error(foundNameWords(host, found))
}

/** `own` and `outside`, each rejecting for a host under a found domain, and for a host the live paths put on the integration path, before it is called. */
export function guardHostResolvers (paths: LiveNamePaths, resolvers: { readonly own: NameLookup, readonly outside: NameLookup }): HostResolvers {
  const pathOf = (name: string): 'integration' | 'engine' => pathInSets(paths.current(), name)
  const guarded = (resolve: NameLookup): NameLookup => {
    const unrouted = withoutIntegrationHosts(resolve, pathOf)
    return async (name) => {
      refuseFoundHost(paths, name)
      return await unrouted(name)
    }
  }
  return { resolveHost: guarded(resolvers.own), resolveOutside: guarded(resolvers.outside) }
}

/** Whether `host` has an empty label (a full stop at its end, or two in a row): a spelling a front refuses, so it is refused here whatever the road. */
const hasEmptyLabel = (host: string): boolean => foldStops(host).split('.').includes('')

/**
 * `fetch`, except that it rejects, before anything is sent, for a URL whose host is under a found domain, and for one whose host the live paths put on the integration path while the host's requests do not leave by
 * a front that decides it (`road`), and for such a host spelled with an empty label whatever the road. A host on the engine path is sent as before.
 */
export function guardHostFetch (paths: LiveNamePaths, road: RequestsRoad, fetch: WebFetch): WebFetch {
  const pathOf = (name: string): 'integration' | 'engine' => pathInSets(paths.current(), name)
  return async (url, init) => {
    const { hostname } = new URL(url)
    refuseFoundHost(paths, hostname)
    if (pathOf(hostname) === 'integration' && (!road.carried() || hasEmptyLabel(hostname))) refuseIntegrationHost(hostname, pathOf)
    return await fetch(url, init)
  }
}

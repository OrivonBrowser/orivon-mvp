// The host's own lookups, kept off every name on the integration path: such a name is dialled by main's fronts, which judge its addresses, so a
// lookup here would show this computer's DNS the name and answer with an address no front checked. The table is the one main sends
// (`live-name-paths.ts`); until main has sent one, no host is on the path, as the host's other readers see it.

import { withoutIntegrationHosts } from '../integration-path-host.js'
import { pathInSets } from '../name-router.js'
import type { LiveNamePaths } from './live-name-paths.js'

/** A lookup of a name: the addresses it has. */
export type NameLookup = (name: string) => Promise<readonly string[]>

export interface HostResolvers {
  /** The host's lookup for the names it fetches (a gateway, a name service). */
  readonly resolveHost: NameLookup
  /** The lookup for what the person asked to run outside the tunnel. */
  readonly resolveOutside: NameLookup
}

/** `own` and `outside`, each rejecting for a host the live paths put on the integration path before it is called. */
export function guardHostResolvers (paths: LiveNamePaths, resolvers: { readonly own: NameLookup, readonly outside: NameLookup }): HostResolvers {
  const pathOf = (name: string): 'integration' | 'engine' => pathInSets(paths.current(), name)
  return {
    resolveHost: withoutIntegrationHosts(resolvers.own, pathOf),
    resolveOutside: withoutIntegrationHosts(resolvers.outside, pathOf)
  }
}

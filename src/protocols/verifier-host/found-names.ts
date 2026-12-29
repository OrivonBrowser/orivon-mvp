// The host never looks up or dials a name under a domain found for a proxy (`../found-domains.ts`): it has no tab route, so it carries no found name at all, and a
// lookup or a request here would tell a resolver, or whatever carries the host's requests, a name only that proxy is to be asked. The table is the one main sends
// (`live-name-paths.ts`), mirrored into the process's name router; `foundNameWords` is what every refusal here says.

import { NAME_ROUTER } from '../name-router.js'

/** The domain found for a proxy that `host` is a name under, as a namespace (`.tunnelled`); undefined when it is under none, or when main has told this process of none. */
export function foundDomainOfHost (host: string): string | undefined {
  return NAME_ROUTER.foundDomainOf(host)
}

/** Why `name`, under the found domain `domain`, is neither looked up nor dialled by the host. */
export function foundNameWords (name: string, domain: string): string {
  return `${name} is under ${domain}, a domain found for a proxy: it opens only through the proxy it was found for, so no resolver is asked about it`
}

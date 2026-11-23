// The hosts the launch's own `--host-resolver-rules` send, by one exact clause, to an address that is not public: the names the bridge
// would refuse (`createDirectAddresses` dials a name only to a public address, since a name that DNS moved onto this computer or its
// network is a rebinding), where the person's own rule put the name there and no lookup did. Chromium resolves such a host by the rule,
// before any lookup, so a session that does not send it to the bridge reaches the address the launch named and no other. The bridge's config
// bypasses them (`proxy-mirror/bridge-mode.ts`); `proxy-mirror/DESIGN.md` says why that widens nothing. Pure.

import { isIP } from 'node:net'
import { isPublicAddress } from '../../protocols/verifier-host/address-records.js'

/** A host a bypass list can name as it is, with no wildcard, port or other syntax of the list's own: what the clause must name. */
const PLAIN_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/

/** The most hosts taken from a value, so that a long command line cannot make the bypass list long. */
export const MOST_LAUNCH_MAPPED_HOSTS = 64

/** The address a clause's target names, whatever port it forces; undefined for a target that is a name, `~NOTFOUND` or anything else. */
function targetAddress (target: string): string | undefined {
  const bare = /^\[([^\]]*)\](?::\d+)?$/.exec(target)?.[1] ?? target.replace(/:\d+$/, '')
  return isIP(bare) === 0 ? undefined : bare
}

/** Whether a clause's `pattern`, which may end in a port, covers `host`: `*` any run of characters and `?` any one, as Chromium reads it. */
function covers (pattern: string, host: string): boolean {
  const source = pattern.replace(/:\d+$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${source}$`, 'i').test(host)
}

/**
 * The hosts `rules` (a `--host-resolver-rules` value) sends to an address literal that is not public, each by a `MAP` clause that names exactly that host
 * and is the first clause that covers it (Chromium takes the first `MAP` that matches). A pattern with a wildcard or a port, a target that is a name or
 * `~NOTFOUND`, a public target, a host that an earlier `MAP` or any `EXCLUDE` clause covers and any host past `MOST_LAUNCH_MAPPED_HOSTS` are left out.
 */
export function launchMappedHosts (rules: string): string[] {
  const clauses = rules.split(',').map((clause) => clause.trim().split(/\s+/))
  const exclusions = clauses.filter(([verb]) => verb?.toUpperCase() === 'EXCLUDE').map(([, pattern]) => pattern ?? '')
  const hosts = new Set<string>()
  clauses.forEach(([verb, pattern, target, ...rest], index) => {
    if (verb?.toUpperCase() !== 'MAP' || pattern === undefined || target === undefined || rest.length > 0 || hosts.size === MOST_LAUNCH_MAPPED_HOSTS) return
    const host = pattern.toLowerCase()
    const address = targetAddress(target)
    if (!PLAIN_HOST.test(host) || address === undefined || isPublicAddress(address) || exclusions.some((exclusion) => covers(exclusion, host))) return
    if (clauses.findIndex(([other, covering]) => other?.toUpperCase() === 'MAP' && covering !== undefined && covers(covering, host)) === index) hosts.add(host)
  })
  return [...hosts]
}

// Whether a connection an app asked for lands on a loopback listener Orivon
// itself runs (the verifier, a held local node, a route front). A loopback
// grant exists for the person's own services; the webRequest gate that keeps
// pages off these ports never sees an orivon.net socket, so the connect
// decision makes the same exclusion (security-model.md T12).

import { classifyAddress } from './address.js'
import { normalizeHost } from './canonical-host.js'
import { LOCALHOST } from './connect-patterns.js'
import { parsePrincipal } from './principal.js'

/** True when any of `hosts` (names or address literals a connection can end up at) is this machine: `localhost`, a loopback address, or the unspecified address, which reaches this machine. */
export function reachesThisComputer (hosts: readonly string[]): boolean {
  return hosts.some((host) => {
    const normalized = normalizeHost(host)
    const cls = classifyAddress(normalized)
    return normalized === LOCALHOST || cls === 'loopback' || cls === 'unspecified'
  })
}

/** `hosts` are the names or address literals the connection can end up at. True when any of them is this machine and `port` is one `isOwnPort` holds against `caller`, the principal that asks. */
export function reachesOwnLoopbackPort (hosts: readonly string[], port: number, isOwnPort: ((port: number, caller: string) => boolean) | undefined, caller: string): boolean {
  if (isOwnPort === undefined || !isOwnPort(port, caller)) return false
  return reachesThisComputer(hosts)
}

/**
 * Whether `caller` is an integration offered by the same origin as `declarer`, an integration too: another declaration of the package that declared the port, such as a reader
 * of the node the package runs. An origin offers one package, and main alone builds either principal from a verified row; a site, an extension, an internal caller and a string
 * that parses to none of these is no integration of it.
 */
export function ofSamePackage (declarer: string, caller: string): boolean {
  const owner = parsePrincipal(declarer)
  const asker = parsePrincipal(caller)
  return owner?.kind === 'integration' && asker?.kind === 'integration' && owner.origin === asker.origin
}

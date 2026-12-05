// `CreateBrokerOptions['ownLoopbackPort']`: the loopback listeners Orivon runs
// itself, and those an installed integration's page declares, which `orivon.net` must
// not dial (policy/own-loopback.ts). Each source is read on every call, because nodes,
// route fronts and installed integrations come and go while the browser runs; the Nym
// SOCKS port and the SOCKS port of a tunnel integration are held node ports.

import { parsePrincipal } from '../policy/principal.js'

/** A range of loopback ports an installed integration's declaration says its page listens on, and the principal that declared it. */
export interface DeclaredListenRange {
  readonly principal: string
  readonly lo: number
  readonly hi: number
}

export interface OwnLoopbackSources {
  /** The ports the .eth verifier listens on: its own road's and one for each tunnel. */
  readonly verifier: () => ReadonlySet<number>
  /** The ports local nodes hold. */
  readonly nodes: () => ReadonlySet<number>
  /** The port ranges each installed integration's declaration lists for its page's listeners. Held for the declaring principal and the integrations of its package. */
  readonly declared: () => readonly DeclaredListenRange[]
  /** Whether a route front (an app's, a website's or a temporary tab's) listens on `port`. */
  readonly routeFront: (port: number) => boolean
}

/**
 * Whether `caller` is an integration offered by the same origin as `declarer`, an integration too: another declaration of the package that declared the port, such as a reader
 * of the node the package runs. An origin offers one package, and main alone builds either principal from a verified row; a site, an extension, an internal caller and a string
 * that parses to none of these is no integration of it.
 */
function ofSamePackage (declarer: string, caller: string): boolean {
  const owner = parsePrincipal(declarer)
  const asker = parsePrincipal(caller)
  return owner?.kind === 'integration' && asker?.kind === 'integration' && owner.origin === asker.origin
}

/**
 * Whether `caller` may not dial `port` on this machine. Orivon's own listeners are refused to every caller. A port an installed integration's
 * declaration lists is refused to every caller but that integration and the other integrations of its package (same origin), whatever grant the caller holds: a caller that
 * names no principal is refused it too. That a caller's own `tcp.connect` pattern names the port opens nothing here: the broker checks that grant separately, for any port.
 */
export function ownLoopbackPortCheck (sources: OwnLoopbackSources): (port: number, caller: string) => boolean {
  return (port, caller) => sources.verifier().has(port) || sources.nodes().has(port) || sources.routeFront(port) ||
    sources.declared().some((range) => port >= range.lo && port <= range.hi && range.principal !== caller && !ofSamePackage(range.principal, caller))
}

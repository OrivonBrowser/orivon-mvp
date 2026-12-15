// `CreateBrokerOptions['ownLoopbackPort']`: the loopback listeners Orivon runs
// itself, and those an installed integration's page declares, which `orivon.net` must
// not dial (policy/own-loopback.ts). Each source is read on every call, because nodes,
// route fronts and installed integrations come and go while the browser runs; the Nym
// SOCKS port and the SOCKS port of a tunnel integration are held node ports.

import { parsePrincipal } from '../policy/principal.js'
import type { OwnLoopbackPort } from '../broker-options.js'

/** A range of loopback ports an installed integration's declaration says its page holds, and the principal that holds it (`declaredListens` narrows what a declaration says to what it must hold). */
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
  /** The port ranges the installed integrations' declarations hold for their pages' listeners. A port is held for the principals whose ranges cover it and the integrations of their packages, and for no other. */
  readonly declared: () => readonly DeclaredListenRange[]
  /** Whether a route front (an app's, a website's or a temporary tab's) listens on `port`. */
  readonly routeFront: (port: number) => boolean
  /** The loopback port the broker keeps free of every listener, which a held port is dialled as (`CreateBrokerOptions.closedPort`), or none while none is picked. */
  readonly closed?: () => number | undefined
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
 * Whether `caller` may not dial or bind `port` on this machine. Orivon's own listeners are refused to every caller. A port an installed integration's
 * declaration holds is refused to every caller but the integrations whose ranges cover it and the other integrations of their packages (same origin), whatever grant the caller holds: a
 * caller that names no principal is refused it too. A port two declarations hold is open to both, so neither is kept off its own listener. That a caller's own `tcp.connect` pattern
 * names the port opens nothing here: the broker checks that grant separately, for any port. The closed port is held for every caller, the integration whose range covers it
 * included (its pick avoids every declared range), so nobody can listen on it and watch the dials to it arrive.
 *
 * `snapshot(caller)` reads the verifier's ports, the nodes' and the declarations once and answers for any number of ports from that read (a route front and the closed port are asked per
 * port, a lookup and no walk): a bind that tries up to 64 ports asks it once per call, where the check above rebuilds the declarations at each ask. Both answer for the same sources, the
 * closed port among them, so a bind loop finds the closed port taken as a dial to it is told it is held.
 */
export function ownLoopbackPortCheck (sources: OwnLoopbackSources): OwnLoopbackPort {
  const check = (port: number, caller: string): boolean => sources.verifier().has(port) || sources.nodes().has(port) || sources.routeFront(port) || sources.closed?.() === port || heldAgainst(sources.declared(), port, caller)
  const snapshot = (caller: string): ((port: number) => boolean) => {
    const verifier = sources.verifier()
    const nodes = sources.nodes()
    const declared = sources.declared()
    return (port) => verifier.has(port) || nodes.has(port) || sources.routeFront(port) || sources.closed?.() === port || heldAgainst(declared, port, caller)
  }
  return Object.assign(check, { snapshot })
}

/** Whether a range covers `port` and none of the ranges that do is `caller`'s, or its package's. */
function heldAgainst (ranges: readonly DeclaredListenRange[], port: number, caller: string): boolean {
  let covered = false
  for (const range of ranges) {
    if (port < range.lo || port > range.hi) continue
    if (range.principal === caller || ofSamePackage(range.principal, caller)) return false
    covered = true
  }
  return covered
}

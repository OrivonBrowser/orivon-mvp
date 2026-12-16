// `CreateBrokerOptions['ownLoopbackPort']`: the loopback listeners Orivon runs
// itself, and those an installed integration's page declares, which `orivon.net` must
// not dial (policy/own-loopback.ts); and the narrower reading a bind makes of it, which
// holds only the listeners that really run (`forBind`). Each source is read on every call,
// because nodes, route fronts and installed integrations come and go while the browser
// runs; the Nym SOCKS port and the SOCKS port of a tunnel integration are held node ports.

import { ofSamePackage } from '../policy/own-loopback.js'
import type { OwnLoopbackPort } from '../broker-options.js'

/** A range of loopback ports an installed integration's declaration says its page holds, and the principal that holds it (`declaredListens` narrows what a declaration says to what it holds against a dial). */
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
  /** The port ranges the installed integrations' declarations hold against a dial. A port is held for the principals whose ranges cover it and the integrations of their packages, and for no other. A bind reads none of it: a declaration holds nothing for a bind. */
  readonly declared: () => readonly DeclaredListenRange[]
  /** Whether a route front (an app's, a website's or a temporary tab's) listens on `port`. */
  readonly routeFront: (port: number) => boolean
  /** The loopback port the broker keeps free of every listener, which a held port is dialled as (`CreateBrokerOptions.closedPort`), or none while none is picked. */
  readonly closed?: () => number | undefined
}

/**
 * Whether `caller` may not dial `port` on this machine. Orivon's own listeners are refused to every caller. A port an installed integration's
 * declaration holds is refused to every caller but the integrations whose ranges cover it and the other integrations of their packages (same origin), whatever grant the caller holds: a
 * caller that names no principal is refused it too. A port two declarations hold is open to both, so neither is kept off its own listener. That a caller's own `tcp.connect` pattern
 * names the port opens nothing here: the broker checks that grant separately, for any port. The closed port is held for every caller, the integration whose range covers it
 * included (its pick avoids every declared range), so nobody can listen on it and watch the dials to it arrive.
 *
 * A declaration holds a port against a dial and against nothing else: a bind reads `forBind`, which holds only the listeners Orivon itself runs and the closed port, so a port a
 * declaration lists and nothing has opened is free to every caller to listen on. Ports another principal's listener really holds are the broker's own record of listeners (`takenPorts`).
 *
 * `forBind.snapshot(caller)` reads the verifier's ports and the nodes' once and answers for any number of ports from that read (a route front and the closed port are asked per
 * port, a lookup and no walk): a bind that tries up to 64 ports asks it once per call. Both answer for the same sources, the closed port among them, so a bind loop finds the closed
 * port taken as a dial to it is told it is held.
 */
export function ownLoopbackPortCheck (sources: OwnLoopbackSources): OwnLoopbackPort {
  const dial = (port: number, caller: string): boolean => sources.verifier().has(port) || sources.nodes().has(port) || sources.routeFront(port) || sources.closed?.() === port || heldAgainst(sources.declared(), port, caller)
  const forBind = (port: number, _caller: string): boolean => sources.verifier().has(port) || sources.nodes().has(port) || sources.routeFront(port) || sources.closed?.() === port
  const snapshot = (_caller: string): ((port: number) => boolean) => {
    const verifier = sources.verifier()
    const nodes = sources.nodes()
    return (port) => verifier.has(port) || nodes.has(port) || sources.routeFront(port) || sources.closed?.() === port
  }
  return Object.assign(dial, { forBind: Object.assign(forBind, { snapshot }) })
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

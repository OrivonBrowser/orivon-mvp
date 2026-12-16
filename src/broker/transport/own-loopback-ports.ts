// `CreateBrokerOptions['ownLoopbackPort']`: the loopback listeners Orivon runs
// itself, and those an installed integration's page declares, which `orivon.net` must
// not dial (policy/own-loopback.ts); and the narrower reading a bind makes of it, which
// holds only the listeners that really run (`forBind`). Each source is read on every call,
// because nodes, route fronts and installed integrations come and go while the browser
// runs; the SOCKS port of each tunnel (the browser's own and a tunnel integration's) is a held node port.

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
  /** The ports chosen for local nodes in this run, whether or not a node listens on one yet: a port a node is given is held for every caller from the pick on. */
  readonly nodes: () => ReadonlySet<number>
  /** The port ranges the installed integrations' declarations hold against a dial. A port is held for the principals whose ranges cover it and the integrations of their packages, and for no other. A bind reads none of it: a declaration holds nothing for a bind. */
  readonly declared: () => readonly DeclaredListenRange[]
  /** Whether a route front (an app's, a website's or a temporary tab's) listens on `port`. */
  readonly routeFront: (port: number) => boolean
  /** The loopback port the broker keeps free of every listener, which a held port is dialled as (`CreateBrokerOptions.closedPort`), or none while none is picked. */
  readonly closed?: () => number | undefined
  /**
   * The TCP ports the listeners of every principal but `caller` and the integrations of its package hold now (the broker's own record of listeners). A declared port is open to a connection from its
   * integration and its package only while none of these listens there. Without it, a declared port is open to them whoever listens there.
   */
  readonly listenedByOthers?: (caller: string) => ReadonlySet<number>
  /** The same for UDP: the ports the sockets of every principal but `caller` and its package hold now, which decide whether a datagram of the declaring integration may reach a declared port. Kept apart from `listenedByOthers`: a TCP listener holds no UDP port. */
  readonly boundByOthers?: (caller: string) => ReadonlySet<number>
}

/**
 * Whether `caller` may not dial `port` on this machine. Orivon's own listeners are refused to every caller. A port an installed integration's
 * declaration holds is refused to every caller but the integrations whose ranges cover it and the other integrations of their packages (same origin), whatever grant the caller holds: a
 * caller that names no principal is refused it too. A port two declarations hold is open to both, so neither is kept off its own listener. That a caller's own `tcp.connect` pattern
 * names the port opens nothing here: the broker checks that grant separately, for any port. The closed port is held for every caller, the integration whose range covers it
 * included (its pick avoids every declared range), so nobody can listen on it and watch the dials to it arrive.
 *
 * A declaration holds a port against a dial and against nothing else. A dial to a declared port from its integration or its package reaches only a listener of theirs on a port this check holds (every port of a range
 * of `HELD_RANGE_PORTS` or fewer, and the ports a wider range's integration listens on; `declaredListens` in `main/verifier/page-node.ts`): where a listener of another principal
 * runs (a bind may have taken the port, since a declaration holds nothing for a bind) the dial is held too (`listenedByOthers`), and a datagram of theirs is held while a UDP socket of another principal holds
 * the port (`forDatagram`, `boundByOthers`): a TCP listener makes no UDP port held, nor a UDP socket a TCP port. A bind reads `forBind`, which holds only the listeners Orivon itself runs and the
 * closed port, so a port a declaration lists and nothing has opened is free to every caller to listen on; the ports another principal's listener really holds are the broker's own record of listeners (`takenPorts`).
 * A caller that is none of the declaring integrations and listens on a declared port itself is held from dialling it as any other caller is, its own listener included.
 *
 * `forBind.snapshot(caller)` reads the verifier's ports and the nodes' once and answers for any number of ports from that read (a route front and the closed port are asked per
 * port, a lookup and no walk): a bind that tries up to 64 ports asks it once per call. Both answer for the same sources, the closed port among them, so a bind loop finds the closed
 * port taken as a dial to it is told it is held.
 */
export function ownLoopbackPortCheck (sources: OwnLoopbackSources): OwnLoopbackPort {
  const heldFor = (othersHold: OwnLoopbackSources['listenedByOthers']) => (port: number, caller: string): boolean => sources.verifier().has(port) || sources.nodes().has(port) || sources.routeFront(port) || sources.closed?.() === port || heldAgainst(sources.declared(), port, caller, othersHold)
  const dial = heldFor(sources.listenedByOthers)
  const forDatagram = heldFor(sources.boundByOthers)
  const forBind = (port: number, _caller: string): boolean => sources.verifier().has(port) || sources.nodes().has(port) || sources.routeFront(port) || sources.closed?.() === port
  const snapshot = (_caller: string): ((port: number) => boolean) => {
    const verifier = sources.verifier()
    const nodes = sources.nodes()
    return (port) => verifier.has(port) || nodes.has(port) || sources.routeFront(port) || sources.closed?.() === port
  }
  return Object.assign(dial, { forBind: Object.assign(forBind, { snapshot }), forDatagram })
}

/**
 * Whether a dial of `caller` to `port` is held: a range covers it and none of the ranges that do is `caller`'s, or its package's; or one does and a listener of another principal runs there, which a
 * bind may have taken because a declaration holds nothing for a bind (`listenedByOthers`), so a dial of the declaring integration never reaches a listener that is not its package's on a port a range here covers.
 */
function heldAgainst (ranges: readonly DeclaredListenRange[], port: number, caller: string, listenedByOthers?: (caller: string) => ReadonlySet<number>): boolean {
  let covered = false
  let letThrough = false
  for (const range of ranges) {
    if (port < range.lo || port > range.hi) continue
    if (range.principal === caller || ofSamePackage(range.principal, caller)) letThrough = true
    else covered = true
  }
  if (letThrough) return listenedByOthers?.(caller).has(port) === true
  return covered
}

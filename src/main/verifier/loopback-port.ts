import { createServer } from 'node:net'
import { TUNNEL_KINDS } from '../route/route-state.js'
import type { TunnelKind } from '../route/route-state.js'

let chosen: number | undefined

/** A range of ports an installed or built-in row's declaration says its page listens on (`DeclaredListen`, `page-node.ts`). */
type DeclaredRange = { readonly lo: number, readonly hi: number }

let declaredRanges: () => readonly DeclaredRange[] = () => []

/**
 * Where every pick of this file reads the ports the rows' declarations hold for their pages' listeners, once per pick: the source the broker's own-port check reads (`declaredListensOf`, `page-node.ts`),
 * given by the verifier subsystem once the registry is up. A pick never takes such a port, so a page that declares a port can listen on it; a pick made before this is given skips none, and a port
 * chosen stays chosen when a row declaring it is installed later (the next pick skips it).
 */
export function skipDeclaredPorts (read: () => readonly DeclaredRange[]): void {
  declaredRanges = read
}

/**
 * Where the port is looked for: below every system's default range for the local end of an outgoing connection
 * (Linux from 32768, Windows and macOS from 49152). A port from that range, as `listen(0)` gives, can be handed to a
 * connection to any loopback server between this choice and the host's bind, and the host then never listens: every
 * name the verifier serves fails until the browser restarts.
 */
export const QUIET_PORTS = { first: 20_000, last: 32_767 } as const
const TRIES = 64

/** Binds `port` on every interface and lets it go: true when it was free. A taken port's error comes a tick later and is dropped. */
export function bindsNow (port: number): boolean {
  const probe = createServer()
  probe.on('error', () => {})
  probe.listen(port)
  const free = probe.address() !== null
  probe.close()
  return free
}

/** Any free port the system gives, from its range for outgoing connections, that `skip` does not refuse: a few are asked for before the pick fails. */
function anyFreePort (skip: (port: number) => boolean = () => false): number {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const probe = createServer()
    probe.listen(0)
    const address = probe.address()
    probe.close()
    if (address !== null && typeof address !== 'string' && !skip(address.port)) return address.port
  }
  throw new Error('could not choose a port for the .eth verifier')
}

/** A quiet free port that none of `avoided` and no declared range holds: the ranges are read once, as this pick starts. */
function pick (avoided: ReadonlySet<number>): number {
  const declared = declaredRanges()
  const skipped = (port: number): boolean => avoided.has(port) || declared.some(({ lo, hi }) => port >= lo && port <= hi)
  return choosePort(Math.random, (candidate) => !skipped(candidate) && bindsNow(candidate), () => anyFreePort(skipped))
}

/** A free port in `QUIET_PORTS`, tried at random; any free port when every try was taken. */
export function choosePort (random: () => number, binds: (port: number) => boolean, fallback: () => number): number {
  const span = QUIET_PORTS.last - QUIET_PORTS.first + 1
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const port = QUIET_PORTS.first + Math.floor(random() * span)
    if (binds(port)) return port
  }
  return fallback()
}

/**
 * A free port for the verifier's loopback server, chosen synchronously,
 * because the resolver-rules switch naming it must be set before app ready
 * and a subsystem's beforeReady cannot wait. Only a bind with no host is
 * synchronous in Node, so for about a millisecond this listens on every
 * interface with no handler, then closes. The verifier host binds the port
 * later; if something took it meanwhile, that bind fails loudly.
 */
export function loopbackPort (): number {
  chosen ??= pick(new Set())
  return chosen
}

const chosenNodePorts = new Map<string, number>()
const chosenRoutePorts = new Map<TunnelKind, number>()

/** Every port the verifier or a node holds: the one a new choice must not be. */
function held (): Set<number> {
  return new Set([loopbackPort(), ...chosenRoutePorts.values(), ...chosenNodePorts.values()])
}

/**
 * A quiet free port for the verifier's listener of `tunnel`, never the own road's, another tunnel's or a node's, and the same for the run. A front on a tunnel splices a connection of
 * its profile's page to this port and a front on none to `loopbackPort()`, so the verifier knows which route a request travels from the port it arrived on (README.md).
 */
export function routePort (tunnel: TunnelKind): number {
  const known = chosenRoutePorts.get(tunnel)
  if (known !== undefined) return known
  const port = pick(held())
  chosenRoutePorts.set(tunnel, port)
  return port
}

/** The port a front on `tunnel` (undefined: on none, the own road's) splices a connection for a name the verifier serves to. */
export function verifierPortFor (tunnel: TunnelKind | undefined): number {
  return tunnel === undefined ? loopbackPort() : routePort(tunnel)
}

/** Every port the verifier listens on: the own road's and each tunnel's. */
export function verifierPorts (): ReadonlySet<number> {
  return new Set([loopbackPort(), ...TUNNEL_KINDS.map(routePort)])
}

/** A quiet free port for the API of the local node `name`, never the verifier's or another node's, and the same until `renewNodePort`. */
export function nodePort (name: string): number {
  const known = chosenNodePorts.get(name)
  if (known !== undefined) return known
  const port = pick(held())
  chosenNodePorts.set(name, port)
  return port
}

/** The ports local nodes hold now, for the gate that keeps every page away from them. A node whose port was never chosen holds none. */
export function heldNodePorts (): ReadonlySet<number> {
  return new Set(chosenNodePorts.values())
}

/** The node's port was taken after it was chosen: the next `nodePort` is another, never the old one. */
export function renewNodePort (name: string): void {
  const taken = chosenNodePorts.get(name)
  const avoided = held()
  if (taken !== undefined) avoided.add(taken)
  chosenNodePorts.set(name, pick(avoided))
}

import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { knownTunnels } from '../route/tunnel-keys.js'
import type { TunnelKind } from '../route/route-state.js'

let chosen: number | undefined

/** The key this run's fronts start a connection to the verifier's listeners with, and the host takes no other connection without (`serve/route-listeners.ts`). */
export const LISTENER_KEY = randomBytes(32).toString('hex')

/** A range of ports an installed or built-in row's declaration says its page listens on (`DeclaredListen`, `page-node.ts`). */
type DeclaredRange = { readonly lo: number, readonly hi: number }

let declaredRanges: () => readonly DeclaredRange[] = () => []

/**
 * Where every pick of this file reads the ports the rows' declarations hold for their pages' listeners, once per pick: the source the broker's check of a dial reads (`declaredListensOf`, `page-node.ts`),
 * given by the verifier subsystem once the registry is up. A declaration steers a pick, never denies it: a pick takes a quiet port no declaration holds, so a page that declares a port can listen on it, and
 * when declarations hold every free port of the quiet band it takes a quiet port ignoring them and says so in the log. A pick made before this is given skips none, and a port chosen stays chosen when a row
 * declaring it is installed later (the next pick skips it).
 */
export function skipDeclaredPorts (read: () => readonly DeclaredRange[]): void {
  declaredRanges = read
}

let closedPort: () => number | undefined = () => undefined

/**
 * Where every pick of this file reads the loopback port the broker keeps free of every listener (`closed-port.ts`, which draws it from `QUIET_PORTS` too): no pick takes it, so no verifier, route or node
 * listener ever lands on it, and a connection of the broker's own to it is refused by the system as to any free port. The port is read at each pick, since it moves when something takes it.
 */
export function keepClear (read: () => number | undefined): void {
  closedPort = read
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

/** Any free port the system gives, from its range for outgoing connections, that `avoided` does not hold: a few are asked for before the pick fails. */
function anyFreePort (avoided: ReadonlySet<number>): number | undefined {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const probe = createServer()
    probe.listen(0)
    const address = probe.address()
    probe.close()
    if (address !== null && typeof address !== 'string' && !avoided.has(address.port)) return address.port
  }
  return undefined
}

/** Every port of the quiet band once, from a random start, until `usable` takes one: a free port is found whenever there is one, which random draws alone do not promise. */
function scanQuiet (random: () => number, usable: (port: number) => boolean): number | undefined {
  const span = QUIET_PORTS.last - QUIET_PORTS.first + 1
  const start = Math.floor(random() * span)
  for (let step = 0; step < span; step++) {
    const port = QUIET_PORTS.first + (start + step) % span
    if (usable(port)) return port
  }
  return undefined
}

/**
 * A free port for `purpose`, a closed phrase the log and the failure read ("the verifier", "the verifier's route on a tunnel", "a local node"). A quiet port that `avoided` and no declared range holds comes first,
 * at random and then by looking at the whole band. Declarations steer a pick and never deny it, because an installed package can list ranges enough to hold the band: when they hold every free port of it, the pick
 * takes a free quiet port they hold (one log line says so), and only a quiet band with nothing that binds goes to the system's range. The declared ranges are read once, as this pick starts.
 */
function pick (purpose: string, alreadyHeld: ReadonlySet<number>): number {
  const kept = closedPort()
  const avoided = kept === undefined ? alreadyHeld : new Set([...alreadyHeld, kept])
  const declared = declaredRanges()
  const unheld = (port: number): boolean => !avoided.has(port) && !declared.some(({ lo, hi }) => port >= lo && port <= hi) && bindsNow(port)
  const steered = drawQuiet(Math.random, unheld) ?? scanQuiet(Math.random, unheld)
  if (steered !== undefined) return steered
  const free = (port: number): boolean => !avoided.has(port) && bindsNow(port)
  const ignoring = declared.length === 0 ? undefined : drawQuiet(Math.random, free) ?? scanQuiet(Math.random, free)
  if (ignoring !== undefined) {
    console.warn(`[ports] ${purpose} takes a port that installed integrations declare: their declarations hold every free port of the quiet band`)
    return ignoring
  }
  const system = anyFreePort(avoided)
  if (system === undefined) throw new Error(`could not choose a port for ${purpose}: no port of the quiet band or of the system's range could be bound (${String(declared.length)} declared ranges, ${String(avoided.size)} ports already held)`)
  return system
}

/** A port of `QUIET_PORTS` that `binds`, tried at random, or none when every try was taken. */
function drawQuiet (random: () => number, binds: (port: number) => boolean): number | undefined {
  const span = QUIET_PORTS.last - QUIET_PORTS.first + 1
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const port = QUIET_PORTS.first + Math.floor(random() * span)
    if (binds(port)) return port
  }
  return undefined
}

/** A free port in `QUIET_PORTS`, tried at random; any free port when every try was taken. */
export function choosePort (random: () => number, binds: (port: number) => boolean, fallback: () => number): number {
  return drawQuiet(random, binds) ?? fallback()
}

/**
 * A free port for the verifier's loopback server, chosen synchronously, because only a bind with no host is synchronous in Node: for about a millisecond this listens on every
 * interface with no handler, then closes. The verifier host binds the port later; if something took it meanwhile, that bind fails loudly. It is never a port a tunnel's route or a node holds.
 */
export function loopbackPort (): number {
  chosen ??= pick('the verifier', held())
  return chosen
}

const chosenNodePorts = new Map<string, number>()
const chosenRoutePorts = new Map<TunnelKind, number>()

/** Every port the verifier or a node holds now: the one a new choice must not be. A port nobody chose yet is not chosen here, so a node's pick before the verifier's reads no declaration the verifier's would. */
function held (): Set<number> {
  return new Set([...chosenVerifierPorts(), ...chosenNodePorts.values()])
}

/** The ports the verifier holds now: the own road's and each tunnel's that was chosen. A port nobody chose yet is not chosen here (`verifierPorts` chooses them all), so a read made on every request picks nothing. */
export function chosenVerifierPorts (): ReadonlySet<number> {
  return new Set([...(chosen === undefined ? [] : [chosen]), ...chosenRoutePorts.values()])
}

/**
 * A quiet free port for the verifier's listener of `tunnel`, never the own road's, another tunnel's or a node's, and the same for the run. A front on a tunnel splices a connection of
 * its profile's page to this port and a front on none to `loopbackPort()`, so the verifier knows which route a request travels from the port it arrived on (README.md).
 */
export function routePort (tunnel: TunnelKind): number {
  const known = chosenRoutePorts.get(tunnel)
  if (known !== undefined) return known
  const port = pick(`the verifier's route on the ${tunnel} tunnel`, held())
  chosenRoutePorts.set(tunnel, port)
  return port
}

/** The port a front on `tunnel` (undefined: on none, the own road's) splices a connection for a name the verifier serves to. */
export function verifierPortFor (tunnel: TunnelKind | undefined): number {
  return tunnel === undefined ? loopbackPort() : routePort(tunnel)
}

/** Every port the verifier listens on: the own road's and each tunnel's. */
export function verifierPorts (): ReadonlySet<number> {
  return new Set([loopbackPort(), ...knownTunnels().map(routePort)])
}

/** A quiet free port for the API of the local node `name`, never the verifier's or another node's, and the same until `renewNodePort`. */
export function nodePort (name: string): number {
  const known = chosenNodePorts.get(name)
  if (known !== undefined) return known
  const port = pick('a local node', held())
  chosenNodePorts.set(name, port)
  return port
}

/** The ports chosen for local nodes in this run, whether or not a node listens on one yet (a dead end's, a tunnel server's, a node's API port): the ports Orivon's own listeners are given, for the gate that keeps every page away from them. A node whose port was never chosen holds none. */
export function heldNodePorts (): ReadonlySet<number> {
  return new Set(chosenNodePorts.values())
}

/** The node's port was taken after it was chosen: the next `nodePort` is another, never the old one. */
export function renewNodePort (name: string): void {
  const taken = chosenNodePorts.get(name)
  const avoided = held()
  if (taken !== undefined) avoided.add(taken)
  chosenNodePorts.set(name, pick('a local node', avoided))
}

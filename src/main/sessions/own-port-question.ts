// Which loopback ports a page may not reach, and whether a request names one: the question the local-node port gate (`local-node-port-gate.ts`) puts to every session the web-request owner covers
// and the embedded-page session's own request listener (`../embed/embed-host.ts`) puts first, because that session sets its own listener and the owner never runs a handler there.
// It imports no `electron` and nothing under `src/loader/`, so the embed directory may ask it. Every port is read at each request: a node, a front or a listener that starts later is covered, one that stops is let go.

import { chosenVerifierPorts, heldNodePorts } from '../verifier/loopback-port.js'
import { reachesLocalNode } from './local-node-ports.js'
import type { FrontPortTest } from './local-node-ports.js'

const NONE: ReadonlySet<number> = new Set()
let integrationPorts: () => ReadonlySet<number> = () => NONE
let routeFrontPort: FrontPortTest = () => false

/** Where the ports of the integrations' listeners are read from: the broker, which is made after this gate is, so each request asks again. */
export function seatIntegrationListenPorts (read: () => ReadonlySet<number>): void {
  integrationPorts = read
}

/** Where the route fronts are asked about a port: the route controller, which is made after this gate is, so each request asks again. It is the question the broker's own-port check puts, so both keep the same fronts. */
export function seatRouteFrontPorts (holds: FrontPortTest): void {
  routeFrontPort = holds
}

/** Whether one of Orivon's route fronts listens on `port` now: asked of the one port a request to this computer names. */
export function gatedFrontPort (port: number): boolean {
  return routeFrontPort(port)
}

/** The ports no page may reach now, bar the route fronts' (`gatedFrontPort` answers for one): Orivon's own nodes', the ports the verifier listens on and every listener an integration holds. Nothing is chosen by asking. */
export function gatedPorts (): ReadonlySet<number> {
  const own = heldNodePorts()
  const verifier = chosenVerifierPorts()
  const theirs = integrationPorts()
  if (verifier.size === 0 && theirs.size === 0) return own
  if (own.size === 0 && verifier.size === 0) return theirs
  return new Set([...own, ...verifier, ...theirs])
}

/** Whether a request to `url` is one a page may not make: it names a port Orivon holds on a name of this computer. A question that cannot be answered refuses. */
export function refusesOwnPort (url: string): boolean {
  try {
    return reachesLocalNode(url, gatedPorts(), gatedFrontPort)
  } catch {
    return true
  }
}

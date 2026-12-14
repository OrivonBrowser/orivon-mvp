// Keeps every page away from the loopback ports Orivon's own listeners hold: the ports Orivon's own nodes hold, the ports the .eth verifier listens on (its own road's and each tunnel's), the
// ports of the route fronts, and the port of every listener an integration holds (the broker lists them by principal). A port an installed integration's declaration holds for its page's
// listener, with nothing listening there yet, is the broker's check alone. A node's HTTP API is a
// loopback server that reads and keeps what it fetched, so a page that could ask it
// would learn from how fast it answers what other sites this computer has opened. Every
// request to such a port, from any tab, app or frame in any session, is cancelled before
// it connects, so a page's own request to such an address does not connect where `orivon.net` is refused (`local-node-ports.ts` names the residual). A load through a front
// names the site and never the front's port, so it is not a request to that port: the front is only the proxy it travels by. The verifier host reads the node from a utility process, which is no
// session, so it is unaffected, and an integration reaches a listener through the broker, under the grants it holds. Registered through the web-request owner, never a raw
// `session.webRequest.onBeforeRequest`, which would replace a sibling's listener.
// Match patterns name hosts one by one and cannot say every spelling of an address, so it takes
// every URL, lets the owner's predicate drop all but the held ports, and decides the host itself.

import { app, session } from 'electron'
import type { Session } from 'electron'
import { forEachAppSession } from '../../loader/electron/serve.js'
import type { Subsystem } from '../registry.js'
import { chosenVerifierPorts, heldNodePorts } from '../verifier/loopback-port.js'
import { reachesLocalNode, requestsHeldPort } from './local-node-ports.js'
import type { FrontPortTest } from './local-node-ports.js'
import { webRequestOwnerFor } from './web-request-owner.js'

const gated = new WeakSet<Session>()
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

/** Whether one of Orivon's route fronts listens on `port` now: asked of the one port a request names. */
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

/** Registers the gate on `target`, once. */
export function installLocalNodePortGate (target: Session, ports: () => ReadonlySet<number> = gatedPorts, front: FrontPortTest = gatedFrontPort): void {
  if (gated.has(target)) return
  gated.add(target)
  webRequestOwnerFor(target).onBeforeRequest(0, { urls: ['<all_urls>'] }, (url) => requestsHeldPort(url, ports(), front), async (details, current) =>
    reachesLocalNode(details.url, ports(), front) ? { ...current, cancel: true } : current)
}

export const localNodePortGateSubsystem: Subsystem = {
  name: 'local-node-port-gate',
  // Without it a page can time a node's store.
  critical: true,
  beforeReady: () => {
    app.on('session-created', (created) => { installLocalNodePortGate(created) })
  },
  afterReady: (ctx) => {
    seatIntegrationListenPorts(() => ctx.broker?.app.integrationListenPortsSync() ?? NONE)
    seatRouteFrontPorts((port) => ctx.routes?.controller.challengeCredentials({ isProxy: true, host: '127.0.0.1', port }) !== undefined)
    installLocalNodePortGate(session.defaultSession)
    forEachAppSession((appSession) => { installLocalNodePortGate(appSession) })
  }
}

// Keeps every page away from the ports local nodes listen on: the ports Orivon's own nodes hold, and the port of every listener an integration holds
// (the broker lists them by principal). A node's HTTP API is a
// loopback server that reads and keeps what it fetched, so a page that could ask it
// would learn from how fast it answers what other sites this computer has opened. Every
// request to such a port, from any tab, app or frame in any session, is cancelled before
// it connects. The verifier host reads the node from a utility process, which is no
// session, so it is unaffected, and an integration reaches a listener through the broker, under the grants it holds. Registered through the web-request owner, never a raw
// `session.webRequest.onBeforeRequest`, which would replace a sibling's listener.
// Match patterns name hosts one by one and cannot say every spelling of an address, so it takes
// every URL, lets the owner's predicate drop all but the held ports, and decides the host itself.

import { app, session } from 'electron'
import type { Session } from 'electron'
import { forEachAppSession } from '../../loader/electron/serve.js'
import type { Subsystem } from '../registry.js'
import { heldNodePorts } from '../verifier/loopback-port.js'
import { reachesLocalNode, requestsHeldPort } from './local-node-ports.js'
import { webRequestOwnerFor } from './web-request-owner.js'

const gated = new WeakSet<Session>()
const NONE: ReadonlySet<number> = new Set()
let integrationPorts: () => ReadonlySet<number> = () => NONE

/** Where the ports of the integrations' listeners are read from: the broker, which is made after this gate is, so each request asks again. */
export function seatIntegrationListenPorts (read: () => ReadonlySet<number>): void {
  integrationPorts = read
}

/** The ports no page may reach now: Orivon's own nodes' and every listener an integration holds. */
export function gatedPorts (): ReadonlySet<number> {
  const own = heldNodePorts()
  const theirs = integrationPorts()
  if (theirs.size === 0) return own
  return own.size === 0 ? theirs : new Set([...own, ...theirs])
}

/** Registers the gate on `target`, once. */
export function installLocalNodePortGate (target: Session, ports: () => ReadonlySet<number> = gatedPorts): void {
  if (gated.has(target)) return
  gated.add(target)
  webRequestOwnerFor(target).onBeforeRequest(0, { urls: ['<all_urls>'] }, (url) => requestsHeldPort(url, ports()), async (details, current) =>
    reachesLocalNode(details.url, ports()) ? { ...current, cancel: true } : current)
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
    installLocalNodePortGate(session.defaultSession)
    forEachAppSession((appSession) => { installLocalNodePortGate(appSession) })
  }
}

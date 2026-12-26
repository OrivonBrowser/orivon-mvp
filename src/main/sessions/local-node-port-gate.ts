// Keeps every page away from the loopback ports Orivon's own listeners hold: the ports Orivon's own nodes hold, the ports the .eth verifier listens on (its own road's and each tunnel's), the
// ports of the route fronts, and the port of every listener an integration holds (the broker lists them by principal). A port an installed integration's declaration holds for its page's
// listener, with nothing listening there yet, is the broker's check alone. A node's HTTP API is a
// loopback server that reads and keeps what it fetched, so a page that could ask it
// would learn from how fast it answers what other sites this computer has opened. Every
// request to such a port, from any tab, app or frame in a session the web-request owner covers, is cancelled before
// it connects (but the one navigation a return pass allows, `own-port-question.ts`), so a page's own request to such an address, or to a name that leads to it, does not connect where `orivon.net` is refused (`local-node-ports.ts` names the residual). A load through a front
// names the site and never the front's port, so it is not a request to that port: the front is only the proxy it travels by. An integration reaches a listener through the broker, under the grants it holds. Registered through the web-request owner, never a raw
// `session.webRequest.onBeforeRequest`, which would replace a sibling's listener. A session that sets its own listener asks the same question (`own-port-question.ts`) in it: the embedded-page
// session does, before anything else. The internal-pages session refuses every request to the network, and an isolated WebContext refuses http and ws and sends https through the broker's own-port check.
// Match patterns name hosts one by one and cannot say every spelling of an address, so it takes
// every URL, lets the owner's predicate drop all but the held ports, and decides the host itself.

import { app, session } from 'electron'
import type { Session } from 'electron'
import { forEachAppSession } from '../../loader/electron/serve.js'
import type { Subsystem } from '../registry.js'
import { createCancelLog } from '../diagnostics/cancel-log.js'
import { namesThisComputerAt, reachesLocalNode, requestsHeldPort } from './local-node-ports.js'
import type { FrontPortTest } from './local-node-ports.js'
import { gatedFrontPort, gatedPorts, nameLeadsToOwnPort, reachesListenerAddress, seatIntegrationListenPorts, seatRouteFrontPorts, spendReturnPass } from './own-port-question.js'
import { webRequestOwnerFor } from './web-request-owner.js'

const gated = new WeakSet<Session>()
const NONE: ReadonlySet<number> = new Set()

/** Registers the gate on `target`, once. */
export function installLocalNodePortGate (target: Session, ports: () => ReadonlySet<number> = gatedPorts, front: FrontPortTest = gatedFrontPort): void {
  if (gated.has(target)) return
  gated.add(target)
  const cancelled = createCancelLog('[local-node-port-gate] a request to this computer could not be judged, so it was cancelled')
  webRequestOwnerFor(target).onBeforeRequest(0, { urls: ['<all_urls>'] }, (url) => requestsHeldPort(url, ports(), front), async (details, current) => {
    try {
      const held = ports()
      const reaches = reachesLocalNode(details.url, held, front) || reachesListenerAddress(details.url) || await nameLeadsToOwnPort(target, details.url, held)
      return reaches && !spendReturnPass(details) ? { ...current, cancel: true } : current
    } catch (error) {
      // The composer takes a failing handler for "no opinion", which is a pass: a gate that cannot tell cancels what its answer depends on. That is a request to a name of this
      // computer; the answer for any other host is a pass whatever the ports are, so it passes as it would have, and a source that fails does not take every page offline.
      try {
        if (!namesThisComputerAt(details.url)) return current
      } catch {
        // A host that cannot be placed is not let through.
      }
      cancelled(error)
      return { ...current, cancel: true }
    }
  })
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

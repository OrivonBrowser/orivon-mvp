// Watches the main frame of every page a website session loads, for `found-discovery.ts`: a tab that leaves by the person's own proxy or by a tunnel integration and
// opens a name the site answers gets the name's top-level domain recorded for that carrier. The listener only reads; no request is changed, held or made. Must be listed
// after routeSubsystem, which it asks how a session leaves, and after foundDomainsSubsystem, whose record it writes. Tied to Electron through the sessions it listens to.

import type { Session } from 'electron'
import type { Subsystem } from '../registry.js'
import { forEachWebsiteSession } from '../sessions/website-sessions.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { createFoundDiscovery } from './found-discovery.js'
import { foundDomains } from './tunnel-domains-subsystem.js'

export const foundDiscoverySubsystem: Subsystem = {
  name: 'found-discovery',
  afterReady: (ctx) => {
    const routes = ctx.routes
    if (routes === undefined) throw new Error('the routes did not start, so no domain is found for a proxy')
    const discovery = createFoundDiscovery({ service: foundDomains, tunnelOf: routes.controller.tunnelOf, tunnelPrincipal: () => routes.activeTunnel()?.principal })
    forEachWebsiteSession((target: Session) => {
      webRequestOwnerFor(target).onResponseStarted({ urls: ['http://*/*', 'https://*/*'], types: ['mainFrame'] }, () => true, (details) => {
        discovery.noticed(target, { url: details.url, resourceType: details.resourceType, fromCache: details.fromCache, headers: details.responseHeaders })
      })
    })
  }
}

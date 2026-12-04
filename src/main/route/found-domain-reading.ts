// What the judge of found domains (`found-domain-fence.ts`) reads in the running browser: the record `tunnel-domains-subsystem.ts` opens, how the route controller says a
// session leaves, which tunnel integration is active, and whether a session's proxy is being set. One reading for every session that is judged, whether the web-request owner runs the
// judgement (`route-subsystem.ts`) or a session's own module does because it sets its own request listener (the embedded-page session), so that none of them reads the
// routes differently. The ways out of an app that have no session, its reach and the route the broker hands its names to, read the route the app leaves by instead. Tied to
// Electron through the record and the per-session changes of proxy it reads.

import { createFoundNameJudge } from './found-domain-fence.js'
import type { FoundDomainJudgeOptions, FoundNameJudge, FoundNameJudgeOptions } from './found-domain-fence.js'
import { foundDomains } from './tunnel-domains-subsystem.js'
import { integrationOf } from './integration-identity.js'
import { proxySetInFlight, proxySetOverran, proxySettled } from './proxy-answers.js'
import type { RouteService } from './route-service.js'

/** What `createFoundDomainJudge` and `createFoundDomainFence` read, over the routes of the running browser. */
export function foundDomainReading (routes: Pick<RouteService, 'controller' | 'activeTunnel'>): Required<Pick<FoundDomainJudgeOptions<object>, 'found' | 'viaOf' | 'principal' | 'changing' | 'settled'>> {
  return {
    found: foundDomains,
    viaOf: routes.controller.tunnelOf,
    principal: () => routes.activeTunnel()?.principal,
    changing: (target) => proxySetInFlight(target) || proxySetOverran(target),
    settled: async (target) => { await proxySettled(target) }
  }
}

/** The judge of the ways out of an app that have no session, over the routes of the running browser: an integration's name is read as the origin that offers it, which is where its route goes. */
export function foundNameJudge (routes: Pick<RouteService, 'hub' | 'activeTunnel'>, options: Pick<FoundNameJudgeOptions, 'log' | 'clock'> = {}): FoundNameJudge {
  return createFoundNameJudge({
    ...options,
    found: foundDomains,
    kindOf: (key) => routes.hub.kindOf(integrationOf(key)?.origin ?? key),
    principal: () => routes.activeTunnel()?.principal
  })
}

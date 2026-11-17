// What the judge of found domains (`found-domain-fence.ts`) reads in the running browser: the record `found-domains-subsystem.ts` opens, how the route controller says a
// session leaves, which tunnel integration is active, and whether a session's proxy is being set. One reading for every session that is judged, whether the web-request owner runs the
// judgement (`route-subsystem.ts`) or a session's own module does because it sets its own request listener (the embedded-page session), so that none of them reads the
// routes differently. Tied to Electron through the record and the per-session changes of proxy it reads.

import type { FoundDomainJudgeOptions } from './found-domain-fence.js'
import { foundDomains } from './found-domains-subsystem.js'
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

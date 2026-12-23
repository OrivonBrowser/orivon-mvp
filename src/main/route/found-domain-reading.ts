// What the judge of found domains (`found-domain-fence.ts`) reads in the running browser: the record `tunnel-domains-subsystem.ts` opens, how the route controller says a
// session leaves, which integration supplies a tunnel, and whether a session's proxy is being set. One reading for every session that is judged, whether the web-request owner runs the
// judgement (`route-subsystem.ts`) or a session's own module does because it sets its own request listener (the embedded-page session), so that none of them reads the
// routes differently. The ways out of an app that have no session, its reach and the route the broker hands its names to, read the route the app leaves by instead. Tied to
// Electron through the record and the per-session changes of proxy it reads.

import { createFoundNameJudge } from './found-domain-fence.js'
import type { FoundDomainJudgeOptions, FoundNameJudge, FoundNameJudgeOptions } from './found-domain-fence.js'
import { foundDomains } from './tunnel-domains-subsystem.js'
import { integrationOf } from './integration-identity.js'
import { withoutIntegrationNames, withoutNames } from './integration-names.js'
import { proxySetInFlight, proxySetOverran, proxySettled } from './proxy-answers.js'
import type { RouteFor } from '../../broker/route/provider.js'
import type { TunnelKind } from './route-state.js'
import type { RouteService } from './route-service.js'

/** What `createFoundDomainJudge` and `createFoundDomainFence` read, over the routes of the running browser. */
export function foundDomainReading (routes: Pick<RouteService, 'controller' | 'tunnelSupplier'>): Required<Pick<FoundDomainJudgeOptions<object>, 'found' | 'viaOf' | 'principal' | 'changing' | 'settled'>> {
  return {
    found: foundDomains,
    viaOf: routes.controller.tunnelOf,
    principal: routes.tunnelSupplier,
    changing: (target) => proxySetInFlight(target) || proxySetOverran(target),
    settled: async (target) => { await proxySettled(target) }
  }
}

/**
 * The judge of the ways out of an app that have no session, over the routes of the running browser: a website's name is judged by the tunnel its sockets go through, that of a tab that shows it included, and an integration's as
 * the origin that offers it, which is where its route goes.
 */
export function foundNameJudge (routes: Pick<RouteService, 'hub' | 'tunnelSupplier'>, options: Pick<FoundNameJudgeOptions, 'log' | 'clock'> = {}): FoundNameJudge {
  return createFoundNameJudge({
    ...options,
    found: foundDomains,
    kindOf: (key) => {
      const offering = integrationOf(key)?.origin
      return offering === undefined ? routes.hub.socketKindOf(key) : routes.hub.kindOf(offering)
    },
    principal: routes.tunnelSupplier
  })
}

/**
 * The routes an integration's instance on a tunnel is given: the tunnel's own (`RouteHub.routeVia`), never handed a name on the integration path, nor one under a domain found for another carrier, as the routes the
 * broker takes for an app are not. The judgement is of the tunnel the instance runs on, whatever the integration's own site is on.
 */
export function tunnelRoutes (routes: Pick<RouteService, 'hub' | 'tunnelSupplier'>, options: Pick<FoundNameJudgeOptions, 'log' | 'clock'> = {}): (route: TunnelKind) => RouteFor {
  // One for each tunnel, kept: a judge counts what it writes down in a minute.
  const judges = new Map<TunnelKind, FoundNameJudge>()
  return (route) => {
    const names = judges.get(route) ?? createFoundNameJudge({ ...options, found: foundDomains, kindOf: () => route, principal: routes.tunnelSupplier })
    judges.set(route, names)
    return withoutNames(withoutIntegrationNames(routes.hub.routeVia(route)), (key, host) => names.refuses(key, host))
  }
}

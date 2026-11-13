// What the host keeps of the routes fronts asked it a host on, enough to tell a request that cannot be a tunnel profile's from one that can. The shell marks every request
// of a tunnel profile's website with its tunnel, so a request with no mark for a host only a tunnel's front asked about did not come from that profile's session: serving
// it would mount the host on the host's own road, which a tunnel profile's page is never to cause. Pure over the router it is handed.

import type { NameOutcome } from '../../name-outcome.js'
import { NAME_ROUTER } from '../../name-router.js'
import type { NameDecision, NameRouter, DecisionRoute } from '../../name-router.js'
import { TUNNEL_ROUTES } from './route-of.js'

/** What a front does with each end of a walk: a stop is a page the verifier serves, as content is. */
export function decisionOfOutcome (outcome: NameOutcome): NameDecision {
  switch (outcome.kind) {
    case 'content':
    case 'stop': return 'content'
    case 'address': return 'address'
    case 'engine': return 'engine'
  }
}

/** Keeps the outcome a front's question on `route` was answered with, as that route's decision for `host`. */
export function noteOutcome (host: string, route: DecisionRoute, outcome: NameOutcome, router: Pick<NameRouter, 'record'> = NAME_ROUTER): void {
  router.record(host, decisionOfOutcome(outcome), route)
}

/** Whether a front of a tunnel was asked about `host` and no front of the host's own road was: an unmarked request for it is not any profile's. */
export function decidedForATunnelOnly (host: string, router: Pick<NameRouter, 'decisionOf'> = NAME_ROUTER): boolean {
  if (router.decisionOf(host, undefined) !== undefined) return false
  return TUNNEL_ROUTES.some((tunnel) => router.decisionOf(host, tunnel) !== undefined)
}

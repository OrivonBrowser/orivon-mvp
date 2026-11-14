// What the host keeps of the end each front's question was answered with, under the route the front asked it on: the decision the router holds for the host there. The route of a request is
// the one its connection arrived on (`route-of.ts`), so nothing here tells a tunnel profile's request from the own road's. Pure over the router it is handed.

import type { NameOutcome } from '../../name-outcome.js'
import { NAME_ROUTER } from '../../name-router.js'
import type { NameDecision, NameRouter, DecisionRoute } from '../../name-router.js'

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

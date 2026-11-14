// What the host keeps of the routes fronts asked it a host on, enough to tell a request that cannot be a tunnel profile's from one that can. The shell marks every request
// of a tunnel profile's website with its tunnel, so a request with no mark for a host only a tunnel's front asked about did not come from that profile's session: serving
// it would mount the host on the host's own road, which a tunnel profile's page is never to cause. Pure over the router and the clock it is handed.

import type { NameOutcome } from '../../name-outcome.js'
import { DECISION_TTL_MS, MAX_DECISIONS, NAME_ROUTER } from '../../name-router.js'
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

/**
 * When the host's own road last carried a request for each host. A decision expires and is evicted, a request the road made does not: a tab on the computer's own network whose
 * connection outlived its decision is still the own road's, and a host a tunnel decided meanwhile does not make its next request a tunnel profile's.
 */
export class OwnRoadSeen {
  readonly #at = new Map<string, number>()

  constructor (private readonly now: () => number = Date.now) {}

  /** Keeps that the own road carried a request for `host` now. The oldest give way past `MAX_DECISIONS`, as the router's decisions do. */
  note (host: string): void {
    const key = host.toLowerCase()
    this.#at.delete(key)
    this.#at.set(key, this.now())
    while (this.#at.size > MAX_DECISIONS) {
      const oldest = this.#at.keys().next()
      if (oldest.done === true) break
      this.#at.delete(oldest.value)
    }
  }

  /** Whether the own road carried a request for `host` within the time a decision stands. */
  recently (host: string): boolean {
    const at = this.#at.get(host.toLowerCase())
    return at !== undefined && this.now() - at < DECISION_TTL_MS
  }
}

/** The own road's requests of this host process. */
export const OWN_ROAD = new OwnRoadSeen()

/**
 * Whether a front of a tunnel was asked about `host`, no front of the host's own road was, and the own road carried no request for it lately: an unmarked request for it is not any
 * profile's.
 */
export function decidedForATunnelOnly (host: string, router: Pick<NameRouter, 'decisionOf'> = NAME_ROUTER, ownRoad: Pick<OwnRoadSeen, 'recently'> = OWN_ROAD): boolean {
  if (router.decisionOf(host, undefined) !== undefined || ownRoad.recently(host)) return false
  return TUNNEL_ROUTES.some((tunnel) => router.decisionOf(host, tunnel) !== undefined)
}

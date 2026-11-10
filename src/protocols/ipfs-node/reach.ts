// Who can open a published site, read from what Orivon knows: whether the router opened a port, what the node says about being dialled, whether
// the person named a relay and whether the node follows a tunnel. Pure, so the whole table is a test. The node's own answer is one boolean
// (`reachable`: a relay holds a reservation for it, or AutoNAT says public), and it says nothing for the first minutes after a start.

/** What the router did with the node's port. `off`: nothing was asked, because publishing is not on, the person switched port opening off, or the node follows a tunnel. */
export type MappingState =
  | { readonly state: 'off' }
  | { readonly state: 'searching' }
  | { readonly state: 'mapped', readonly port: number }
  | { readonly state: 'none' }
  | { readonly state: 'not-public' }

/** Why visitors cannot open the sites, as far as the router's port can tell: the contract also names `no-public-relay` and `symmetric-nat`, which only hole punching can know. */
export type Unreachable = 'no-port-mapping' | 'router-not-public' | 'blocked' | 'tunnel'

export type Reach =
  | { readonly reach: 'direct' | 'relay' | 'checking' | 'off' }
  | { readonly reach: 'unreachable', readonly reason: Unreachable }

export interface ReachInput {
  /** The person keeps published sites announced. */
  readonly announcing: boolean
  /** The node follows a tunnel, so it listens nowhere and no router is asked. */
  readonly tunnel: boolean
  /** The person named a relay. */
  readonly relay: boolean
  readonly mapping: MappingState
  /** The node says it can be reached now. */
  readonly reachable: boolean
  /** The node has run for long enough with its present arguments for AutoNAT's answer to count. */
  readonly settled: boolean
}

/**
 * How long a node runs before a "not reachable" counts. AutoNAT asks first 10 s after a start and a verdict changes after three agreeing
 * answers, a minute apart; the figure is provisional until measured on routers that do and do not map.
 */
export const SETTLE_MS = 120_000

/**
 * The reading `published()` states. A node that is reached is `direct` when a port is mapped (the address is exposed whichever path the check
 * took) or no relay is named, and `relay` when only a relay is. One that is not reached is `checking` until it has run for `SETTLE_MS`,
 * except a node that follows a tunnel with no relay, which can never be reached; then the reason is the router's, as far as it was asked.
 */
export function reachOf (input: ReachInput): Reach {
  if (!input.announcing) return { reach: 'off' }
  if (input.reachable) return { reach: input.relay && input.mapping.state !== 'mapped' ? 'relay' : 'direct' }
  if (input.tunnel && !input.relay) return { reach: 'unreachable', reason: 'tunnel' }
  if (!input.settled) return { reach: 'checking' }
  if (input.tunnel) return { reach: 'unreachable', reason: 'tunnel' }
  switch (input.mapping.state) {
    case 'mapped': return { reach: 'unreachable', reason: 'blocked' }
    case 'not-public': return { reach: 'unreachable', reason: 'router-not-public' }
    default: return { reach: 'unreachable', reason: 'no-port-mapping' }
  }
}

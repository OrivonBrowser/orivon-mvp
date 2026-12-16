// Who can open a published site, read from what Orivon knows: whether the router opened a port, what the node says about being dialled and about
// punching a hole, whether the person named a relay and whether the node follows a tunnel. Pure, so the whole table is a test. The node's own answer
// about being dialled is one boolean (`reachable`: a relay holds a reservation for it, or AutoNAT says public), and it says nothing for the first
// minutes after a start; a node that punches adds the word `punch` (`PunchState`), which follows the relays it finds with no restart.

/** What the router did with the node's port. `off`: nothing was asked, because publishing is not on, the person switched port opening off, or the node follows a tunnel. */
export type MappingState =
  | { readonly state: 'off' }
  | { readonly state: 'searching' }
  | { readonly state: 'mapped', readonly port: number }
  | { readonly state: 'none' }
  | { readonly state: 'not-public' }

/** Why visitors cannot open the sites: the closed set `published()` states. The last two are the node's own verdicts on punching a hole (`PunchState`). */
export type Unreachable = 'no-port-mapping' | 'router-not-public' | 'blocked' | 'tunnel' | 'no-public-relay' | 'symmetric-nat'

/**
 * What a node that punches says of it, in the node's own words (`punch` in `GET /orivon/provided`): `off` without `--punch-port`; `checking` while
 * a relay or a second sight of the node's address is still being looked for; `ready` when a relay holds a place and two relays agree on the address
 * visitors dial; `symmetric-nat` when they disagree on the port, which is a router that maps each destination apart; `no-public-relay` when a minute
 * after the start no place is held and no relay is left to ask. The last can become `ready` again.
 */
export const PUNCH_STATES = ['off', 'checking', 'ready', 'symmetric-nat', 'no-public-relay'] as const
export type PunchState = typeof PUNCH_STATES[number]

/** The two words of `PunchState` that say punching cannot work here: what a browser that punched falls back to listening for. */
export const PUNCH_FAILURES = ['symmetric-nat', 'no-public-relay'] as const
export type PunchFailure = typeof PUNCH_FAILURES[number]

/** The failure a node's punch word names, or none for any other word. */
export function punchFailureOf (punch: unknown): PunchFailure | undefined {
  return PUNCH_FAILURES.find((failure) => failure === punch)
}

export type Reach =
  | { readonly reach: 'direct' | 'punch' | 'relay' | 'checking' | 'off' }
  | { readonly reach: 'unreachable', readonly reason: Unreachable }

/** What the node says of being reached: that peers can dial it now, and what it says of punching a hole. */
export interface NodeReach {
  readonly reachable: boolean
  readonly punch?: PunchState | undefined
}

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
  /** What the node says of punching a hole; absent for a node that does not, which reads as `off`. */
  readonly punch?: PunchState | undefined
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
 *
 * A node that punches decides for itself: `ready` is `punch`, and its two verdicts are the reasons `symmetric-nat` and `no-public-relay`, said
 * without waiting for `SETTLE_MS`, because the node has already waited for what it needs. Its `reachable` then only says some relay holds a place,
 * which is no way in for visitors unless the person named that relay. A node that follows a tunnel does not punch, so its word is not read.
 */
export function reachOf (input: ReachInput): Reach {
  if (!input.announcing) return { reach: 'off' }
  const punch = input.tunnel ? 'off' : input.punch ?? 'off'
  if (punch === 'ready') return { reach: 'punch' }
  if (punch !== 'off') {
    if (input.reachable && input.relay) return { reach: 'relay' }
    if (punch === 'checking') return { reach: 'checking' }
    return { reach: 'unreachable', reason: punch }
  }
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

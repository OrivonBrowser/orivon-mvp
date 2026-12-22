// How long the host waits at each step, by the route its requests travel (../route-pace.ts). A route that opens a stream
// in a few seconds and needs several round trips of about a second each before a first byte stretches the step that waits on the
// network (a name's proof) by how much slower the route is; on a direct connection it is what it was written as.

import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE, ceilingWait } from '../route-pace.js'
import { HARD_LIMIT_FACTOR } from './serve/mount-deadline.js'
import type { RoutePace } from '../route-pace.js'
import { MAX_GATHER_MS } from './gather-protocol.js'

export interface Pace {
  /** How long a name is proved, and its content may then give nothing, before the load fails. */
  readonly mountTimeoutMs: number
}

/** The wait below, written for a direct connection. */
const MOUNT_TIMEOUT_MS = 45_000

export function paceOn (route: RoutePace): Pace {
  return { mountTimeoutMs: route.firstWait(MOUNT_TIMEOUT_MS) }
}

/**
 * How long a call the host makes to an integration (through main, to its instance on the route) is waited on: `directMs`, written for a direct connection, stretched by the pace of the route the call is
 * answered on, and never past `MAX_GATHER_MS`, the most main lets one call take. A direct route keeps `directMs` exactly. A route that is not up yet is given the time it may need to come up when `first`
 * is set, as a name's proof is (`paceOn(route).mountTimeoutMs`); a read of a mount that was made on the route is not.
 */
export function callDeadlineMs (route: RoutePace, directMs: number, first = false): number {
  const stretched = first ? route.firstWait(directMs) : route.wait(directMs)
  return Math.min(MAX_GATHER_MS, Math.max(directMs, stretched))
}

/** The most a mount can take on a route of this kind, its hard limit (`serve/mount-deadline.ts`), whatever it has measured: the shell asks the host for a mount and must not give up before the host does. */
export function mountCeilingMs (tunnelled: boolean): number {
  return (tunnelled ? ceilingWait({ ...TUNNEL_PROFILE }, MOUNT_TIMEOUT_MS) : MOUNT_TIMEOUT_MS) * HARD_LIMIT_FACTOR
}

/** The route of requests that leave through the tunnel, or the direct one. A tunnel route keeps what it has measured. */
export function routeFor (tunnelled: boolean): RoutePace {
  return tunnelled ? new RouteMeter(TUNNEL_PROFILE) : DIRECT_ROUTE
}

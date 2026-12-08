// How long the host waits at each step, by the route its requests travel (../route-pace.ts). A mixnet opens a stream in
// a few seconds and needs several round trips of about a second each before a first byte, so the steps that wait on the
// network (the light client's first sync, a name's proof, and each request the proof sends to an execution server) are
// stretched by how much slower the route is; on a direct connection they are what they were written as.

import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE, ceilingWait } from '../route-pace.js'
import type { RoutePace } from '../route-pace.js'
import { MAX_GATHER_MS } from './gather-protocol.js'

export interface Pace {
  /** How long a `.eth` load waits for the light client's first sync before it says "cannot verify yet". */
  readonly syncWaitMs: number
  /** How long a name is proved before the load fails. */
  readonly mountTimeoutMs: number
  /** How long after the host starts the shared light client starts syncing if no `.eth` name has asked for it by then; see below. */
  readonly lightClientStartAfterMs: number
  /** How long the light client waits on the first execution server before it asks the next too. */
  readonly rpcHedgeMs: number
  /** How long the light client waits on one execution server before it may give up on it (`light-client/rpc-failover.ts` says when); inside `mountTimeoutMs`, which waits on a proof of several of its requests. */
  readonly rpcAttemptTimeoutMs: number
}

/** What the light client takes of a pace. */
export interface LightClientPace {
  readonly syncWaitMs: number
  readonly startAfterMs: number
  /** How long the first execution server is waited on before the next is asked too. */
  readonly rpcHedgeMs: number
  /** How long one execution server is waited on before it may be given up on. */
  readonly rpcAttemptTimeoutMs: number
  /** The longest wait between two tries after a failed start; `MAX_RETRY_MS` when absent. */
  readonly maxRetryMs?: number
  /** Whether a request waiting for the first sync is answered with a failed start's reason at once, instead of after its whole wait; the tries go on behind it. */
  readonly releaseOnFailure?: boolean
}

/** The waits below, written for a direct connection. */
const SYNC_WAIT_MS = 8_000
const MOUNT_TIMEOUT_MS = 45_000
/** How long the first execution server is waited on before the next is asked too. */
export const RPC_HEDGE_MS = 1_000
/** How long one execution server is waited on, headers and body, before it may be given up on (`light-client/rpc-failover.ts` says when). */
export const RPC_ATTEMPT_TIMEOUT_MS = 10_000
/** How long the endpoints are left alone between a pass that found no usable answer and the one more pass that follows it: a load-balanced server may answer the same request from another backend, and a rate limit has a moment to ease. The same on every route, since it waits for no network. */
export const RPC_AGAIN_MS = 300
/** The longest one request waits, in all, for execution servers that rate limited it to be ready again, when the caller's own signal does not end it sooner: a page's read is given 30 s. The same on every route, as the pause above is. */
export const RPC_RATE_LIMIT_PATIENCE_MS = 30_000

/**
 * The light client's first sync fetches about two megabytes from the beacon API, which a mixnet carries at some 15 to 20
 * kilobytes a second: two minutes in which every other request through the same tunnel crawls, an `ipfs://` page included.
 * On a slow route the client starts when a `.eth` name first needs it, or three minutes after the host starts (so the stored
 * checkpoint is still renewed while a `.eth` name is never visited), whichever comes first.
 */
const SLOW_ROUTE_START_AFTER_MS = 3 * 60_000

export function paceOn (route: RoutePace): Pace {
  return {
    syncWaitMs: route.firstWait(SYNC_WAIT_MS),
    mountTimeoutMs: route.firstWait(MOUNT_TIMEOUT_MS),
    lightClientStartAfterMs: route.slow() ? SLOW_ROUTE_START_AFTER_MS : 0,
    // The light client sends these only once it has synced over the route, so the route is up: no allowance for it coming up.
    rpcHedgeMs: route.wait(RPC_HEDGE_MS),
    rpcAttemptTimeoutMs: route.wait(RPC_ATTEMPT_TIMEOUT_MS)
  }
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

/** The most `paceOn(route).mountTimeoutMs` can be for a route of this kind, whatever it has measured: the shell asks the host for a mount and must not give up before the host does. */
export function mountCeilingMs (tunnelled: boolean): number {
  return tunnelled ? ceilingWait({ ...TUNNEL_PROFILE }, MOUNT_TIMEOUT_MS) : MOUNT_TIMEOUT_MS
}

/** The route of requests that leave through the tunnel, or the direct one. A tunnel route keeps what it has measured. */
export function routeFor (tunnelled: boolean): RoutePace {
  return tunnelled ? new RouteMeter(TUNNEL_PROFILE) : DIRECT_ROUTE
}

export function lightClientPace (pace: Pace): LightClientPace {
  return { syncWaitMs: pace.syncWaitMs, startAfterMs: pace.lightClientStartAfterMs, rpcHedgeMs: pace.rpcHedgeMs, rpcAttemptTimeoutMs: pace.rpcAttemptTimeoutMs }
}

/** What a light client given no pace takes: the direct connection's, starting at once. */
export const DIRECT_LIGHT_CLIENT_PACE: LightClientPace = lightClientPace(paceOn(DIRECT_ROUTE))

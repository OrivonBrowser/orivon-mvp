// How long the host waits at each step, by the route its requests travel (../route-pace.ts). A mixnet opens a stream in
// a few seconds and needs several round trips of about a second each before a first byte, so the steps that wait on the
// network (the light client's first sync, a name's proof, and each request the proof sends to an execution server) are
// stretched by how much slower the route is; on a direct connection they are what they were written as.

import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE, ceilingWait } from '../route-pace.js'
import { HARD_LIMIT_FACTOR } from './serve/mount-deadline.js'
import type { RoutePace } from '../route-pace.js'

export interface Pace {
  /** How long a `.eth` load waits for the light client's first sync before it says "cannot verify yet". The load's own deadline starts after it. */
  readonly syncWaitMs: number
  /** How long a name is proved, and its content may then give nothing, before the load fails. */
  readonly mountTimeoutMs: number
  /** How long after the host starts the shared light client starts syncing if no `.eth` name has asked for it by then; see below. */
  readonly lightClientStartAfterMs: number
  /** How long the light client waits on the first execution server before it asks the next too. */
  readonly rpcHedgeMs: number
  /** How long the light client waits on one execution server before it may give up on it (`light-client/rpc-failover.ts` says when); inside `mountTimeoutMs`, which waits on a proof of several of its requests. */
  readonly rpcAttemptTimeoutMs: number
  /** How long a beacon server may send nothing before the light client asks the next (`light-client/beacon-failover.ts`). */
  readonly beaconSilenceMs: number
  /** How long a beacon server may send nothing at all before the light client asks the next too. */
  readonly beaconHedgeMs: number
}

/** What the light client takes of a pace. */
export interface LightClientPace {
  readonly syncWaitMs: number
  readonly startAfterMs: number
  /** How long the first execution server is waited on before the next is asked too. */
  readonly rpcHedgeMs: number
  /** How long one execution server is waited on before it may be given up on. */
  readonly rpcAttemptTimeoutMs: number
  /** How long a beacon server may send nothing before the next is asked. */
  readonly beaconSilenceMs: number
  /** How long a beacon server may send nothing at all before the next is asked too. */
  readonly beaconHedgeMs: number
}

/**
 * The waits below, written for a direct connection. The first sync asks the beacon server five times and reads about 1 MB, some
 * 250 KB of it on the wire compressed (more the older the checkpoint), up to about 2 MB unpacked: 35 s carries even that at
 * 512 kbit/s with 600 ms round trips.
 */
const SYNC_WAIT_MS = 35_000
const MOUNT_TIMEOUT_MS = 45_000
/** How long the first execution server is waited on before the next is asked too. */
export const RPC_HEDGE_MS = 1_000
/** How long one execution server is waited on, headers and body, before it may be given up on (`light-client/rpc-failover.ts` says when). */
export const RPC_ATTEMPT_TIMEOUT_MS = 10_000
/** How long a beacon server may send nothing, before its headers or in its body, before it may be given up on. */
export const BEACON_SILENCE_MS = 5_000
/**
 * How long a beacon server may send nothing at all before the next is asked beside it. Past what a healthy server takes to
 * begin on a new connection with round trips of 600 ms, so that it stays rare.
 */
export const BEACON_HEDGE_MS = 2_000
/** How long the endpoints are left alone between a pass that found no usable answer and the one more pass that follows it: a load-balanced server may answer the same request from another backend, and a rate limit has a moment to ease. The same on every route, since it waits for no network. */
export const RPC_AGAIN_MS = 300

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
    rpcAttemptTimeoutMs: route.wait(RPC_ATTEMPT_TIMEOUT_MS),
    // The first sync may be what brings a tunnel up.
    beaconSilenceMs: route.firstWait(BEACON_SILENCE_MS),
    beaconHedgeMs: route.firstWait(BEACON_HEDGE_MS)
  }
}

/** The most a mount can take on a route of this kind, the wait for the first sync and then the mount's hard limit (`serve/mount-deadline.ts`), whatever it has measured: the shell asks the host for a mount and must not give up before the host does. */
export function mountCeilingMs (tunnelled: boolean): number {
  const most = (directMs: number): number => tunnelled ? ceilingWait({ ...TUNNEL_PROFILE }, directMs) : directMs
  return most(SYNC_WAIT_MS) + most(MOUNT_TIMEOUT_MS) * HARD_LIMIT_FACTOR
}

/** The route of requests that leave through the tunnel, or the direct one. A tunnel route keeps what it has measured. */
export function routeFor (tunnelled: boolean): RoutePace {
  return tunnelled ? new RouteMeter(TUNNEL_PROFILE) : DIRECT_ROUTE
}

export function lightClientPace (pace: Pace): LightClientPace {
  return { syncWaitMs: pace.syncWaitMs, startAfterMs: pace.lightClientStartAfterMs, rpcHedgeMs: pace.rpcHedgeMs, rpcAttemptTimeoutMs: pace.rpcAttemptTimeoutMs, beaconSilenceMs: pace.beaconSilenceMs, beaconHedgeMs: pace.beaconHedgeMs }
}

/** What a light client given no pace takes: the direct connection's, starting at once. */
export const DIRECT_LIGHT_CLIENT_PACE: LightClientPace = lightClientPace(paceOn(DIRECT_ROUTE))

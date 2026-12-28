// How long the light client waits at each step, by the route its requests travel (`../../../../protocols/route-pace.ts`). A mixnet opens a stream in a few seconds and needs several round trips of
// about a second each before a first byte, so the steps that wait on the network (the first sync, and each request a proof sends to an execution server) are stretched by how much slower the
// route is; on a direct connection they are what they were written as.

import { DIRECT_ROUTE } from '../../../../protocols/route-pace.js'
import type { RoutePace } from '../../../../protocols/route-pace.js'

/** What the light client takes of a pace. */
export interface LightClientPace {
  /** How long a read waits for the first sync before it says "cannot verify yet". */
  readonly syncWaitMs: number
  /** How long after it is made the client waits before it starts syncing, unless a read has asked for it by then. */
  readonly startAfterMs: number
  /** How long the first execution server is waited on before the next is asked too. */
  readonly rpcHedgeMs: number
  /** How long one execution server is waited on, headers and body, before it may be given up on (`rpc-failover.ts` says when); inside the wait of a proof of several requests. */
  readonly rpcAttemptTimeoutMs: number
  /** How long a beacon server may send nothing before the next is asked. */
  readonly beaconSilenceMs: number
  /** How long a beacon server may send nothing at all before the next is asked beside it. */
  readonly beaconHedgeMs: number
  /** The longest wait between two tries after a failed start; `MAX_RETRY_MS` when absent. */
  readonly maxRetryMs?: number
}

/**
 * The waits below, written for a direct connection. The first sync asks the beacon server five times and reads about 1 MB, some 250 KB of it on the wire compressed (more the older the checkpoint), up to
 * about 2 MB unpacked: 35 s carries even that at 512 kbit/s with 600 ms round trips.
 */
const SYNC_WAIT_MS = 35_000
/** How long the first execution server is waited on before the next is asked too. */
export const RPC_HEDGE_MS = 1_000
/** How long one execution server is waited on, headers and body, before it may be given up on (`rpc-failover.ts` says when). */
export const RPC_ATTEMPT_TIMEOUT_MS = 10_000
/** How long a beacon server may send nothing, before its headers or in its body, before it may be given up on. */
export const BEACON_SILENCE_MS = 5_000
/** Past what a healthy server takes to begin on a new connection with round trips of 600 ms, so that it stays rare. */
export const BEACON_HEDGE_MS = 2_000
/** How long the endpoints are left alone between a pass that found no usable answer and the one more pass that follows it: a load-balanced server may answer the same request from another backend, and a rate limit has a moment to ease. The same on every route, since it waits for no network. */
export const RPC_AGAIN_MS = 300
/** The longest one request waits, in all, for execution servers that rate limited it to be ready again, when the caller's own signal does not end it sooner: a page's read is given 30 s. The same on every route, as the pause above is. */
export const RPC_RATE_LIMIT_PATIENCE_MS = 30_000

/**
 * The light client's first sync fetches about two megabytes from the beacon API, which a mixnet carries at some 15 to 20 kilobytes a second: two minutes in which every other request through the
 * same tunnel crawls, an `ipfs://` page included. On a slow route the client starts when a read first needs it, or three minutes after it is made (so the stored checkpoint is still renewed while
 * nothing reads), whichever comes first.
 */
const SLOW_ROUTE_START_AFTER_MS = 3 * 60_000

export function lightClientPaceOn (route: RoutePace): LightClientPace {
  return {
    syncWaitMs: route.firstWait(SYNC_WAIT_MS),
    startAfterMs: route.slow() ? SLOW_ROUTE_START_AFTER_MS : 0,
    // The light client sends these only once it has synced over the route, so the route is up: no allowance for it coming up.
    rpcHedgeMs: route.wait(RPC_HEDGE_MS),
    rpcAttemptTimeoutMs: route.wait(RPC_ATTEMPT_TIMEOUT_MS),
    // The first sync may be what brings a tunnel up.
    beaconSilenceMs: route.firstWait(BEACON_SILENCE_MS),
    beaconHedgeMs: route.firstWait(BEACON_HEDGE_MS)
  }
}

/** What a light client given no pace takes: the direct connection's, starting at once. */
export const DIRECT_LIGHT_CLIENT_PACE: LightClientPace = lightClientPaceOn(DIRECT_ROUTE)

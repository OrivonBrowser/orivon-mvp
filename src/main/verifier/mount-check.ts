// The one check a mount of a page passes before main makes its stamp, for a source that runs as a page (`gather-answerer.ts`) and for the row of an address scheme (`protocol-answerer.ts`).
// A mount that names the page's origin is stamped only when the key the call carries is the key the host holds that origin's mounts to on the call's route, so a call that names one site's
// origin under another key is denied and nothing is stamped or handed. The host holds the salt that key is made with, so this holds a call to an origin and a key that agree with each other,
// and does not prove the person is loading that origin: that is what a load main has in flight proves (`loads-in-flight.ts`), checked next.

import { randomBytes } from 'node:crypto'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'
import { CodeStorageStopped, PartitionUnnamed } from './code-partitions.js'

export interface MountCheckDeps {
  /**
   * The stamp of the space the browser keeps for the page at `origin` on `route`, with the top-level site it counts for, made as a code stamp is (the partition's name and the generation a Delete of the site
   * raised): what a source or a row is handed, never the host's key, so a Delete retires it and the next load is handed another. Throws `CodeStorageStopped` or `PartitionUnnamed` when none can be named
   * (code storage is stopped); any other throw is `unavailable`. Without it a mount is handed the host's key.
   */
  readonly spaceOf?: (origin: string, route: FetchRoute) => { readonly space: string, readonly site?: string }
  /**
   * The key the host holds the mount of the page at `origin` on `route` to, as it makes it from the salt main gave it (`partitionStoreKey` of `partitionOnRoute`). A mount that names an origin is stamped only when
   * the key it carries is this one. Without it no mount that names an origin is stamped.
   */
  readonly keyOf?: (origin: string, route: FetchRoute) => string
  /**
   * Whether main has a load in flight for the page at `origin` on `route` (`loads-in-flight.ts`): a mount that names an origin is stamped only for one. Without it no mount that names an origin is stamped.
   */
  readonly inFlight?: (origin: string, route: FetchRoute) => boolean
  /** Told a line, once each time the browser stops being able to name a page's space and once when it can again, with how many loads went without one, for the report. */
  readonly log?: (line: string) => void
}

/** What a mount names: its origin when its partition is a page's, the route of the call, and the key the host holds the mount to. */
export interface MountCall {
  readonly origin?: string
  readonly route?: FetchRoute
  /** The load has no profile space, so `partition` is a key made for the load alone: nothing is stamped, and the sender is told of nothing. */
  readonly unspaced?: boolean
  readonly partition: string
}

export type MountSpace =
  /**
   * `space` is what the mount is handed: the stamp when `stamped`, the host's key when the call names no origin or no stamp is made, and a key made for this load alone when code storage is stopped.
   * `keeps` is false when the sender is to be told of nothing: a load with no profile space, and a load served while code storage is stopped.
   */
  | { readonly ok: true, readonly space: string, readonly site?: string, readonly stamped: boolean, readonly keeps: boolean }
  | { readonly ok: false, readonly code: 'denied' | 'unavailable' }

/** `served` names what the check is made for in the line it logs ("a source", "an address scheme"). */
export function createMountCheck ({ spaceOf, keyOf, inFlight, log }: MountCheckDeps, served: string): (call: MountCall) => MountSpace {
  /** The mounts denied for naming a page with no load in flight, noted at each power of ten with the count, never the page. */
  let unloaded = 0
  /** The page loads served since the browser could last name a space, each under a key made for it alone and handed to no sender. */
  let without = 0
  const named = (): void => {
    if (without === 0) return
    log?.(`[verifier] the browser can name the space of a page load again; ${String(without)} loads of ${served} went without one and kept nothing`)
    without = 0
  }
  const unnamed = (error: unknown): void => {
    if (without++ > 0) return
    const why = error instanceof Error ? error.message.slice(0, 200) : 'the cause is not known'
    log?.(`[verifier] the browser cannot name the space of a page load (${why}): loads of ${served} are served with nothing kept for their site until it can, 1 so far`)
  }

  return (call) => {
    if (call.unspaced === true) return { ok: true, space: call.partition, stamped: false, keeps: false }
    if (call.origin === undefined || spaceOf === undefined) return { ok: true, space: call.partition, stamped: false, keeps: true }
    const route = call.route ?? 'direct'
    let key: string | undefined
    try { key = keyOf?.(call.origin, route) } catch { return { ok: false, code: 'unavailable' } }
    if (key === undefined || call.partition !== key) return { ok: false, code: 'denied' }
    // The key proves the origin and the key agree, not that the person is loading it: only a page main has a request in flight for, on this route, is stamped.
    let loading = false
    try { loading = inFlight?.(call.origin, route) === true } catch { return { ok: false, code: 'unavailable' } }
    if (!loading) {
      unloaded += 1
      if (/^10*$/.test(String(unloaded))) log?.(`[verifier] a mount named a page that main has no load in flight for and was denied (${String(unloaded)} so far)`)
      return { ok: false, code: 'denied' }
    }
    try {
      const space = spaceOf(call.origin, route)
      named()
      return { ok: true, ...space, stamped: true, keeps: true }
    } catch (error) {
      // Only a stopped store is served: a refusal for another reason (a list that is full) fails the load, and is not counted as a stopped one. The row may keep under the key made for this load; only a Clear reaches it.
      if (!(error instanceof CodeStorageStopped || error instanceof PartitionUnnamed)) return { ok: false, code: 'unavailable' }
      unnamed(error)
      return { ok: true, space: randomBytes(32).toString('base64url'), stamped: false, keeps: false }
    }
  }
}

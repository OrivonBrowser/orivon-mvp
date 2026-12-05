// The one check a mount of a page passes before main makes its stamp, for a source that runs as a page (`gather-answerer.ts`) and for the row of an address scheme (`protocol-answerer.ts`).
// A mount that names the page's origin is stamped only when the key the call carries is the key the host holds that origin's mounts to on the call's route, so a call that names one site's
// origin under another key is denied and nothing is stamped or handed. The host holds the salt that key is made with, so this holds a call to an origin and a key that agree with each other,
// and does not prove the person is loading that origin.

import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'

export interface MountCheckDeps {
  /**
   * The stamp of the space the browser keeps for the page at `origin` on `route`, with the top-level site it counts for, made as a code stamp is (the partition's name and the generation a Delete of the site
   * raised): what a source or a row is handed, never the host's key, so a Delete retires it and the next load is handed another. Throws when none can be named (code storage is stopped). Without it a mount is handed the host's key.
   */
  readonly spaceOf?: (origin: string, route: FetchRoute) => { readonly space: string, readonly site?: string }
  /**
   * The key the host holds the mount of the page at `origin` on `route` to, as it makes it from the salt main gave it (`partitionStoreKey` of `partitionOnRoute`). A mount that names an origin is stamped only when
   * the key it carries is this one. Without it no mount that names an origin is stamped.
   */
  readonly keyOf?: (origin: string, route: FetchRoute) => string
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
  /** `space` is what the mount is handed: the stamp when `stamped`, the host's key when the call names no origin or no stamp is made. `keeps` is false when the sender is to be told of nothing (a load with no profile space). */
  | { readonly ok: true, readonly space: string, readonly site?: string, readonly stamped: boolean, readonly keeps: boolean }
  | { readonly ok: false, readonly code: 'denied' | 'unavailable' }
  /** The origin and key agree, and the browser cannot name the space now (`spaceOf` threw): the caller decides whether to serve the load without one. */
  | { readonly ok: false, readonly code: 'unnamed', readonly error: unknown }

export function checkMount ({ spaceOf, keyOf }: MountCheckDeps, call: MountCall): MountSpace {
  if (call.unspaced === true) return { ok: true, space: call.partition, stamped: false, keeps: false }
  if (call.origin === undefined || spaceOf === undefined) return { ok: true, space: call.partition, stamped: false, keeps: true }
  const route = call.route ?? 'direct'
  let key: string | undefined
  try { key = keyOf?.(call.origin, route) } catch { return { ok: false, code: 'unavailable' } }
  if (key === undefined || call.partition !== key) return { ok: false, code: 'denied' }
  try { return { ok: true, ...spaceOf(call.origin, route), stamped: true, keeps: true } } catch (error) { return { ok: false, code: 'unnamed', error } }
}

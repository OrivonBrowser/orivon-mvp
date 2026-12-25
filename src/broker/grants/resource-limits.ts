// An origin's resource ALLOWANCES -- how many concurrent sockets and how
// many filesystem bytes it may use at once. Split out of grant-ledger.ts
// (code-guidelines.md Rule 2) along the seam that file's own README.md
// design notes already named: this is a "how much may this origin use"
// question, a different concern from "what was this origin actually
// granted" (grant-persistence.ts) or "may this origin still install what it
// offers" (update-safety.ts), and none of the three ever need to share a
// comparison or a write path.
//
// Pure functions over the caller's own record, same shape as
// update-safety.ts and declined-consent.ts -- GrantLedger keeps the record
// and the public surface, this file keeps the rules.

import { LIMITS } from '../../contracts/index.js'
import type { CapabilityKind, Grant, Manifest } from '../../contracts/index.js'

/** The fields of an origin's record this module reads and writes. `GrantLedger`'s own `OriginRecord` satisfies it structurally. */
export interface ResourceLimitsRecord {
  manifest: Manifest | undefined
  /** A restored app's, until a manifest is registered: its declared quota holds from the start. */
  pinnedManifest?: Manifest
  fsBytesUsed: number
  /** The last measurement of the folder failed, and none has succeeded since. */
  fsUnmeasured?: boolean
  readonly grants: ReadonlyMap<CapabilityKind, Grant>
}

/**
 * How many sockets this origin may hold at once: what its manifest declared
 * (`net.concurrentSockets`), clamped to `LIMITS.concurrentSockets`, or
 * `LIMITS.defaultConcurrentSockets` when it declared nothing.
 *
 * CLAMPED, not rejected, and the manifest validator deliberately accepts a
 * larger number for the same reason: changing the platform ceiling must
 * never turn an already-published manifest into an invalid one.
 *
 * Takes the record itself (possibly `undefined`, for an origin `GrantLedger`
 * has no row for yet) rather than an origin string, so merely asking about
 * an origin never creates a row for it -- `GrantLedger.socketAllowance`
 * reads via `#origins.get`, not `#record`, to preserve that.
 */
export function socketAllowance (record: Pick<ResourceLimitsRecord, 'manifest' | 'fsBytesUsed'> | undefined): number {
  const declared = record?.manifest?.capabilities.net?.concurrentSockets
  if (declared === undefined) return LIMITS.defaultConcurrentSockets
  return Math.min(declared, LIMITS.concurrentSockets)
}

/** The declared storage size a live `fs` grant was last bounded by, while the registered manifest names no `fs` at all. */
const heldQuotas = new WeakMap<ResourceLimitsRecord, { readonly grant: Grant, readonly bytes: number }>()

/**
 * Called with the manifest about to be registered, and returns it. A manifest that drops `fs` leaves the grant live, and
 * nothing of it says how much that grant may store: the size declared before stays until the grant is made anew.
 */
export function keepFsQuota (record: ResourceLimitsRecord, next: Manifest): Manifest {
  const grant = record.grants.get('fs')
  const declared = (record.manifest ?? record.pinnedManifest)?.capabilities.fs?.quotaBytes
  if (grant !== undefined && declared !== undefined && next.capabilities.fs === undefined) heldQuotas.set(record, { grant, bytes: declared })
  return next
}

/**
 * The quota check AND the reservation, as one synchronous step. Reading
 * the counter and only updating it later -- after an `await` -- lets every
 * concurrent caller observe the same pre-write value and all pass; the
 * ONLY thing that closes that gap is doing both in the same synchronous
 * turn, before anything yields to another call. No lock is needed for
 * that: JavaScript does not interleave two synchronous stretches of code,
 * only what sits either side of an `await`.
 *
 * Returns false, reserving nothing, when `bytes` would push the running
 * total over `quotaBytes`. Reserves unconditionally (and returns true)
 * when the origin has no declared quota -- `quotaBytes?: number` is
 * optional -- mirroring the old unconditional counter, so a quota added
 * to the manifest later still sees every byte written before it existed.
 *
 * The caller must call `releaseFsBytes` for whatever it reserved here if
 * the write does not end up landing.
 */
export function reserveFsBytes (record: ResourceLimitsRecord, bytes: number): boolean {
  const declared = (record.manifest ?? record.pinnedManifest)?.capabilities.fs?.quotaBytes
  const held = heldQuotas.get(record)
  const kept = held !== undefined && held.grant === record.grants.get('fs') ? held.bytes : undefined
  const quotaBytes = kept === undefined ? declared : Math.min(kept, declared ?? kept)
  // What an unmeasured folder holds is unknown, so under a quota it may not grow.
  if (quotaBytes !== undefined && bytes > 0 && (record.fsUnmeasured === true || record.fsBytesUsed + bytes > quotaBytes)) return false
  record.fsBytesUsed += bytes
  return true
}

/** Adds bytes already on disk -- measured, not requested -- so no quota check applies; `undefined` says the folder could not be measured. */
export function chargeFsBytes (record: ResourceLimitsRecord, bytes: number | undefined): void {
  record.fsUnmeasured = bytes === undefined
  record.fsBytesUsed += bytes ?? 0
}

/**
 * Refunds a reservation `reserveFsBytes` made for a write that did not
 * land -- refused before the real I/O ran, or that I/O itself rejected.
 * Clamped at zero rather than trusted to balance exactly, so a mismatched
 * caller degrades to an over-strict quota instead of a negative counter
 * that would then let a future write past the real limit.
 */
export function releaseFsBytes (record: ResourceLimitsRecord, bytes: number): void {
  record.fsBytesUsed = Math.max(0, record.fsBytesUsed - bytes)
}

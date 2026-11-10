// What a person chose for where one site loads from, and the part of it a request to the host carries. `protocol.ts` re-exports it, so the
// host's whole vocabulary stays one import.
import type { RecordType } from '../resolution/records.js'
import type { HeldTransport } from '../resolution/walk.js'

/**
 * How one site is mounted: what the person chose for it about where it loads from (the row to load through before the others, `from`,
 * and whether a second source is compared), `only`, the one record, by its own type, that an update check of an installed
 * app holds the load to, `holdUnchecked`, the transports over which the site holds a broad grant not yet confirmed for a source
 * nothing checks, which the walk then refuses to fetch from, and `holdsSiteData`, that the site keeps data a plain http server's files
 * would read, which the walk offers that row for instead of fetching from it. A mount held to a record or held back from unchecked
 * sources is kept apart from the same site mounted without it.
 */
export interface LoadChoice {
  readonly from?: string
  readonly crossCheck: boolean
  readonly only?: RecordType
  readonly holdUnchecked?: readonly HeldTransport[]
  readonly holdsSiteData?: true
}

/** A `LoadChoice` as a request to the host carries it, each field present only when set. */
export interface HostLoadChoice {
  readonly loadFrom?: string
  readonly crossCheck?: true
  readonly holdUnchecked?: readonly HeldTransport[]
  readonly holdsSiteData?: true
}

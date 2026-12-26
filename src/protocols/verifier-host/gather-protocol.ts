// What the verifier host and main say to each other about sources that run as pages: the code their calls are made under, the bounds of
// each call's parts and the shapes of a call and of a failure. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

import { namesContentByAddress, readerChecks } from '../../standards/record-reading.js'
import { RECORD_TYPES } from '../../standards/record-types/index.js'

/** The code the host's calls to a source that runs as a page are made under, and the record types a page may fetch by their address. */
export const GATHER_CODE = 'DATA_GATHERING_0_1'
export type GatherRecordType = string
/** The record types a page may fetch by their address: those whose content a bare value names outright, in the order of the record types' data. */
export const GATHER_RECORD_TYPES: readonly string[] = RECORD_TYPES.map((definition) => definition.recordType).filter(namesContentByAddress)
/**
 * The record types a source that runs as a page may gather: those a page may fetch by address whose bytes the host has no hash to check, so the source's word that it checked them is
 * all there is. Content a reader checks block by block (`readerChecks`) is hashed by that reader, which a page would only claim to have done, so a source of such a type is never a page.
 */
export const PAGE_SOURCE_RECORD_TYPES: readonly string[] = GATHER_RECORD_TYPES.filter((type) => !readerChecks(type))
export type PageSourceRecordType = string
/** The most bytes one read of a source hands back, and the longest text of a mount's id, a record's value, a path and the key of the profile space. */
export const MAX_GATHER_READ_BYTES = 1024 * 1024
export const MAX_MOUNT_ID = 64
export const MAX_GATHER_VALUE = 2048
export const MAX_GATHER_PATH = 1024
export const MAX_GATHER_PARTITION = 64
/** The longest time main waits for one call to a source, and the most hops a mount may report. */
export const MAX_GATHER_MS = 60_000
export const MAX_GATHER_HOPS = 4
export const MAX_GATHER_REFUSALS = 16

/** The party the calls a page's fetch makes to a source are on behalf of: "fetch for example.com", the page's site as a host. */
export const FETCH_PARTY = /^fetch for [a-z0-9.-]{1,253}$/

/** The party for a fetch the page of `origin` asked for, cut down to what a metering key and a progress line may carry; a caller with no origin is a page all the same. */
export function fetchPartyOf (origin: string | undefined): string {
  let host = ''
  try {
    host = origin === undefined ? '' : new URL(origin).hostname
  } catch {
    host = ''
  }
  return `fetch for ${host.toLowerCase().replace(/[^a-z0-9.-]/g, '-').slice(0, 253) || 'a-page'}`
}

/**
 * A source an installed integration brought that runs as a page: the browser calls it to mount a record, to read the site's files in chunks
 * and to report how it checked them (`integration-source.ts`). `row` is the registry's id for it, as `EndpointSource.row` is.
 */
export interface GatherSource {
  readonly row: string
  readonly record: PageSourceRecordType
  /** The name the person reads for the row, from the declaration. */
  readonly name: string
}

/** What the host needs to call sources that run as pages: the rows, and the per-profile salt the key of a profile space is made with (`partition-key.ts`). Never sent anywhere else. */
export interface GatherConfig {
  readonly sources: readonly GatherSource[]
  readonly partitionSalt: string
}

/** One call to a source, in the shapes of `DATA_GATHERING_0_1`'s gather group. */
export type GatherCall =
  | { readonly fn: 'mount', readonly recordType: PageSourceRecordType, readonly value: string, readonly partition: string }
  | { readonly fn: 'read', readonly value: string, readonly mountId: string, readonly path: string, readonly offset: number, readonly length: number }
  | { readonly fn: 'report', readonly mountId: string }

/** Why a call to a source got no answer: the codes a call through the standards ends in. */
export type GatherFailure = 'unavailable' | 'timeout' | 'denied' | 'limit' | 'invalid' | 'closed'
export const GATHER_FAILURES: readonly GatherFailure[] = ['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed']

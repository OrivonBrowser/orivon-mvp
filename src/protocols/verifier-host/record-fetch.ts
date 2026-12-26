// What a page's code asks of the record types that name their content by its hash through a standard code (`DATA_GATHERING_0_1.fetch`): the
// bytes of one file of the content a record names, read through the person's rows for the record's type exactly as a load of a name reads
// them, in a partition of the asking principal's own. The page names a record by its type and value, never a name: only a record that fixes
// its content is read (a content id, a content reference, a transaction id, an info-hash), because a mutable one would send the walk to look
// something up the page chose (a DNS name, a key's latest value). A row the person left Off is not asked, a row set to Ask is not offered (a page
// cannot raise a load question), and the walk takes only a row whose content the core could check, so the identity the page is told is the
// one it supplied.

import type { PartitionSlots } from '../gateways/partition-slots.js'
import type { ResolvedName } from '../registry.js'
import type { InstalledRows } from '../resolution/load-order.js'
import { RecordsNotLoaded } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'
import { sourceOf } from './provenance-limits.js'
import { codeReadRefusal, pathRefusal, readFailure, readSignal, readSiteFile, refuse } from './code-reads.js'
import { FETCH_PARTY, MAX_CONTENT_TYPE, PAGE_SOURCE_RECORD_TYPES } from './protocol.js'
import type { HostReplies, HostRequest } from './protocol.js'
import { fixedPointerOf } from './typed-address.js'
import type { FixedSites } from './serve/sites.js'

type RecordFetch = Extract<HostRequest, { kind: 'record-fetch' }>

/** Whether main says the word of the installed reader behind a row counts as the check of the bytes it served (`failingClosed`). */
export type ReaderCounts = (row: string, signal?: AbortSignal) => Promise<boolean>

/** A record a page named, ready for the walk: the label its mount is kept under, the name and the one record it stands for, and the identity of the content. */
export interface FixedRecord {
  readonly label: string
  readonly names: ResolvedName
  readonly identity: string
}

/** The record `value` names under `recordType`, as a walk takes it; or why it is no record a fetch may read. */
export function fixedRecordOf (recordType: string, value: string): FixedRecord | string {
  const made = fixedPointerOf(recordType, value)
  if (typeof made === 'string') return made
  // A type a source that runs as a page reads is a record of its own type; the others are a name's contenthash, as a reader that checks them reads it.
  const type = PAGE_SOURCE_RECORD_TYPES.includes(recordType) ? recordType as NameRecord['type'] : 'contenthash'
  const record: NameRecord = { type, pointer: made.pointer, provenance: { via: 'address' } }
  return { label: `record:${recordType}:${made.identity}`, names: { name: made.name, resolver: 'address', records: [record] }, identity: made.identity }
}

/** A content type a page may be told is printable ASCII (and `MAX_CONTENT_TYPE` characters at most). */
const SHOWN_TYPE = /^[\x20-\x7e]+$/

/** The most reads of records one principal's partition has going at once: a page that holds many slow reads leaves the rest of the provider's calls, and a load of a site through the same source, room. */
export const FETCHES_PER_PARTITION = 2

/**
 * The file at the path of the record a page named, read in the principal's own partition and held to `maxBytes`; a failure of the read is the reply.
 * `slots` bounds the reads a partition has going at once, and `installed` names the row that served for the person (never for the page). A row whose check is the word of an installed reader
 * that `readerCounts` says does not count is passed over inside the walk, so the next row serves the page when it checks the content itself.
 */
export async function recordFetch (request: RecordFetch, sites: FixedSites, slots: PartitionSlots, installed: InstalledRows, readerCounts: ReaderCounts, cancelled?: AbortSignal): Promise<HostReplies['record-fetch']> {
  const refusal = codeReadRefusal(request.partition, request.maxBytes) ?? pathRefusal(request.path) ?? (FETCH_PARTY.test(request.party) ? undefined : 'the party of a fetch is not one this host serves')
  if (refusal !== undefined) return refuse(refusal)
  const fixed = fixedRecordOf(request.recordType, request.value)
  if (typeof fixed === 'string') return refuse(fixed)
  const signal = readSignal(cancelled)
  try {
    return await slots.run(async () => await readRecord(request, fixed, sites, installed, readerCounts, signal), signal, request.partition)
  } catch (error) {
    return readFailure(error, signal)
  }
}

async function readRecord (request: RecordFetch, fixed: FixedRecord, sites: FixedSites, installed: InstalledRows, readerCounts: ReaderCounts, signal: AbortSignal): Promise<HostReplies['record-fetch']> {
  try {
    const { site } = await sites.getRecords(fixed.label, { names: fixed.names, party: request.party, readerCounts }, request.partition, request.route, signal)
    // A hop the source followed means the content is not the one the record names (a reference to a feed, a source that reported a mutable step): the identity the page supplied would not be its.
    if (site.servedFrom?.checks !== 'verified' || site.pointers.some((step) => step.step !== 'contenthash')) {
      return { ok: false, failure: 'unverifiable', reason: 'the content read is not the one the record names' }
    }
    const read = await readSiteFile(site, request.path, request.maxBytes, signal)
    if (!read.ok) return read
    const typed = read.contentType !== undefined && read.contentType.length <= MAX_CONTENT_TYPE && SHOWN_TYPE.test(read.contentType)
    const served = site.servedFrom.source
    const checkedBy = site.servedFrom.checkedBy?.id
    return { ok: true, bytes: read.bytes, ...(typed && { contentType: read.contentType as string }), identity: fixed.identity, ...(served !== undefined && { servedBy: sourceOf(served, installed).name }), ...(checkedBy !== undefined && { checkedBy }) }
  } catch (error) {
    // No row of the person's loads this kind of record: a page is not told whether that is a row left Off or a kind this build cannot load, only that nothing served it.
    if (error instanceof RecordsNotLoaded && error.failure === 'unsupported') return { ok: false, failure: 'unavailable', reason: 'no source the person has turned on loads that record' }
    return readFailure(error, signal)
  }
}

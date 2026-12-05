// What a page's code asks of the record types that name their content by its hash through a standard code (`DATA_GATHERING_0_1.fetch`): the
// bytes of one file of the content a record names, read through the person's rows for the record's type exactly as a load of a name reads
// them, in a partition of the asking principal's own. The page names a record by its type and value, never a name: only a record that fixes
// its content is read (a content id, a Swarm reference, a transaction id, an info-hash), because a mutable one would send the walk to look
// something up the page chose (a DNS name, an IPNS record). A row the person left Off is not asked, a row set to Ask is not offered (a page
// cannot raise a load question), and the walk takes only a row whose content the core could check, so the identity the page is told is the
// one it supplied.

import { CID } from 'multiformats/cid'
import { recordIdentity } from '../../standards/record-identity.js'
import type { PartitionSlots } from '../gateways/partition-slots.js'
import type { ResolvedName } from '../registry.js'
import type { InstalledRows } from '../resolution/load-order.js'
import { parseArweaveId, parseMagnet } from '../resolution/pointer-text.js'
import { RecordsNotLoaded } from '../resolution/records.js'
import type { ContentPointer, NameRecord } from '../resolution/records.js'
import { parseReference, referenceCid } from '../swarm/reference.js'
import { sourceOf } from './provenance-limits.js'
import { codeReadRefusal, pathRefusal, readFailure, readSignal, readSiteFile, refuse } from './code-reads.js'
import { FETCH_PARTY, MAX_CONTENT_TYPE } from './protocol.js'
import type { HostReplies, HostRequest } from './protocol.js'
import type { FixedSites } from './serve/sites.js'

type RecordFetch = Extract<HostRequest, { kind: 'record-fetch' }>

/** Whether main says the word of the installed reader behind a row counts as the check of the bytes it served (`failingClosed`). */
export type ReaderCounts = (row: string, signal?: AbortSignal) => Promise<boolean>

/** The codec of a libp2p key: a content id with it names an IPNS name, which is looked up and not read. */
const LIBP2P_KEY = 0x72
/** What a content id or a reference is written with; the only text any of their spellings holds. */
const WORD = /^[A-Za-z0-9]{1,128}$/
const INFOHASH_V1 = /^(?:btih:)?([0-9a-fA-F]{40})$/
const INFOHASH_V2 = /^btmh:(1220[0-9a-fA-F]{64})$/

const NOT_THE_WEB = 'a page reaches the web through its own network grants, never through a fetch by address'

/** A record a page named, ready for the walk: the label its mount is kept under, the name and the one record it stands for, and the identity of the content. */
export interface FixedRecord {
  readonly label: string
  readonly names: ResolvedName
  readonly identity: string
}

/** The pointer `value` names in the spelling `recordType` uses, or why it names none. */
function pointerOf (recordType: string, value: string): { readonly pointer: ContentPointer, readonly name: string } | string {
  switch (recordType) {
    case 'ipfs': {
      if (!WORD.test(value)) return 'an IPFS record is a content id and nothing else: no path, no name and no key'
      let cid: CID
      try {
        cid = CID.parse(value).toV1()
      } catch {
        return 'that is not a content id'
      }
      if (cid.code === LIBP2P_KEY) return 'a key names something that is looked up, not content'
      return { pointer: { kind: 'ipfs', cid: cid.toString() }, name: cid.toString() }
    }
    case 'bzz': {
      const reference = WORD.test(value) ? parseReference(value) : undefined
      if (reference === undefined) return 'a Swarm record is a reference of 64 hexadecimal characters or a Swarm content id'
      const cid = referenceCid(reference)
      return { pointer: { kind: 'swarm', cid }, name: cid }
    }
    case 'arw': {
      const id = parseArweaveId(value)
      return id === undefined ? 'an Arweave record is a transaction id of 43 characters' : { pointer: { kind: 'arweave', id }, name: id }
    }
    case 'magnet': {
      const v1 = INFOHASH_V1.exec(value)?.[1]
      const v2 = INFOHASH_V2.exec(value)?.[1]
      // Only the info-hash of a link goes on: its trackers and web seeds are the page's text, which no source is handed.
      const parsed = value.startsWith('magnet:?') ? parseMagnet(value) : parseMagnet(`magnet:?xt=urn:${v2 === undefined ? `btih:${v1 ?? ''}` : `btmh:${v2}`}`)
      return parsed === undefined ? 'a torrent record is an info-hash, bare or in a magnet link' : { pointer: { kind: 'magnet', infohash: parsed.infohash, version: parsed.version }, name: parsed.infohash }
    }
    case 'https': case 'http': return NOT_THE_WEB
    default: return `a ${recordType.slice(0, 32)} record is not content a fetch by address can read`
  }
}

/** The record `value` names under `recordType`, as a walk takes it; or why it is no record a fetch may read. */
export function fixedRecordOf (recordType: string, value: string): FixedRecord | string {
  const made = pointerOf(recordType, value)
  if (typeof made === 'string') return made
  const identity = recordIdentity(made.pointer)
  if (identity === undefined) return `a ${recordType} record that names no content by its hash is not read`
  // The address spells these two as a content record would be; the others have no address, and are records of their own type.
  const type = recordType === 'arw' || recordType === 'magnet' ? recordType : 'contenthash'
  const record: NameRecord = { type, pointer: made.pointer, provenance: { via: 'address' } }
  return { label: `record:${recordType}:${identity}`, names: { name: made.name, resolver: 'address', records: [record] }, identity }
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
    const { site } = await sites.getRecords(fixed.label, { names: fixed.names, party: request.party, readerCounts }, request.partition, request.route)
    // A hop the source followed means the content is not the one the record names (a Swarm reference to a feed, a source that reported a mutable step): the identity the page supplied would not be its.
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

// What an address typed after a claimed scheme is, read from the record type the claim says its addresses are of: a DNS name the claim reads through its DNSLink, content named outright by
// its hash, or a key. Pure and a leaf: the host's walk, its record fetch and its sites read these tests, and so does main (the publisher of a site an integration is offered from), so that
// they cannot disagree. Decided from the claim's record type and the address, never from a scheme or an integration.

import { CID } from 'multiformats/cid'
import { recordIdentity } from '../../standards/record-identity.js'
import type { ProtocolAddresses } from '../address.js'
import { parseContentPath } from '../ipfs/names.js'
import { dnsName } from '../resolution/dns-name.js'
import { parseArweaveId, parseMagnet } from '../resolution/pointer-text.js'
import { dnsNameOf } from '../resolution/record-address.js'
import type { ContentPointer, NameRecord } from '../resolution/records.js'
import { recordTypeOf } from '../resolution/walk.js'
import type { SchemeClaim } from '../scheme-claims.js'
import { parseReference, referenceCid } from '../swarm/reference.js'

/** The codec of a libp2p key: a content id with it names an IPNS name, which is looked up and not read. */
const LIBP2P_KEY = 0x72
/** What a content id or a reference is written with; the only text any of their spellings holds. */
const WORD = /^[A-Za-z0-9]{1,128}$/
const INFOHASH_V1 = /^(?:btih:)?([0-9a-fA-F]{40})$/
const INFOHASH_V2 = /^btmh:(1220[0-9a-fA-F]{64})$/

const NOT_THE_WEB = 'a page reaches the web through its own network grants, never through a fetch by address'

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

/** What a record type's own spelling of `value` names, as a walk takes it: the pointer, the name it is kept under, and the identity of the content. */
export interface FixedPointer {
  readonly pointer: ContentPointer
  readonly name: string
  readonly identity: string
}

/** The content `value` names outright under `recordType`, by its hash; or why it names none (a name, a key, a path, a DNS name, the web). */
export function fixedPointerOf (recordType: string, value: string): FixedPointer | string {
  const made = pointerOf(recordType, value)
  if (typeof made === 'string') return made
  const identity = recordIdentity(made.pointer)
  if (identity === undefined) return `a ${recordType} record that names no content by its hash is not read`
  return { ...made, identity }
}

/**
 * The key a typed address names, as a name's record that names one is: the key, as the address spells it (`via: 'address'`), and that record. Undefined for an address that is not a key (a content id
 * names content, a DNS name is read through its DNSLink, a word names none) or whose claim says its addresses are of another record type than a key's. One test for the walk and for whoever asks
 * whether an address is a key of the claim's identity.
 */
export function keyRecordOf (claim: SchemeClaim, name: string): { readonly key: string, readonly record: NameRecord } | undefined {
  const target = claim.identity === undefined || typeof fixedPointerOf(claim.identity, name) !== 'string' ? undefined : parseContentPath(`/ipns/${name}`)
  if (target?.kind !== 'ipns-key') return undefined
  const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipns-key', key: target.key }, provenance: { via: 'address' } }
  return recordTypeOf(record) === claim.identity ? { key: target.key, record } : undefined
}

/**
 * The record `name` is when it is written after a scheme whose claim says its addresses name content of the type the DNS name's value names: a pointer for the host to look up,
 * `provenance` DNS. Undefined for any other name (a content id, a key, a name the browser serves itself), and for a claim whose addresses are of another type or of none,
 * which the integration's own refusal answers as before.
 */
export function dnsRecordOf (addresses: Pick<ProtocolAddresses, 'servedName'>, claim: Pick<SchemeClaim, 'identity'>, name: string): NameRecord | undefined {
  const domain = dnsName(name)
  if (domain === undefined || claim.identity === undefined || addresses.servedName(domain) !== undefined) return undefined
  const record: NameRecord = { type: 'contenthash', pointer: { kind: 'dnslink', domain }, provenance: { via: 'dns', domain } }
  return recordTypeOf(record) === claim.identity ? record : undefined
}

/**
 * A typed DNS name's record as the records its values are: one per usable DNSLink value and the name's DDOC record, so the walk tries each value in the order they sort and a value that serves
 * nothing hands it on to the next. The record itself when the table reads no DNS name (`read` absent) or the record holds a value already.
 */
export async function valuesOfDnsName (
  named: NameRecord, scheme: string, signal: AbortSignal,
  read: ((domain: string, signal: AbortSignal, scheme: string) => Promise<readonly NameRecord[]>) | undefined
): Promise<readonly NameRecord[]> {
  const domain = dnsNameOf(named)
  return read === undefined || domain === undefined ? [named] : await read(domain, signal, scheme)
}

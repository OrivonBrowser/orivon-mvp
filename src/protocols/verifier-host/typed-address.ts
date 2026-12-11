// What an address typed after a claimed scheme is, read from the record type the claim says its addresses are of: a DNS name the claim reads through its DNSLink, content named outright by
// its hash, or a key. Pure and a leaf: the host's walk, its record fetch and its sites read these tests, and so does main (the publisher of a site an integration is offered from), so that
// they cannot disagree. Decided from the claim's record type and the address, never from a scheme or an integration.

import { CID } from 'multiformats/cid'
import { recordIdentity } from '../../standards/record-identity.js'
import { contentOf, keyOf, readsDnsNames } from '../../standards/record-reading.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import type { ProtocolAddresses } from '../address.js'
import { dnsName } from '../resolution/dns-name.js'
import { dnsNameOf } from '../resolution/record-address.js'
import type { ContentPointer, NameRecord } from '../resolution/records.js'
import type { SchemeClaim } from '../scheme-claims.js'

/** What a content id is written with; the only text any spelling of one holds. */
const WORD = /^[A-Za-z0-9]{1,128}$/

const NOT_THE_WEB = 'a page reaches the web through its own network grants, never through a fetch by address'

/** Why `value` names no content of `recordType`: the words a page that asked is told. */
function refusalOf (recordType: string, value: string): string {
  switch (recordType) {
    case 'ipfs': {
      if (!WORD.test(value)) return 'an IPFS record is a content id and nothing else: no path, no name and no key'
      try {
        if (CID.parse(value).code === recordTypeDefinition(recordType)?.key?.codec) return 'a key names something that is looked up, not content'
      } catch {
        // Not a content id at all.
      }
      return 'that is not a content id'
    }
    case 'bzz': return 'a Swarm record is a reference of 64 hexadecimal characters or a Swarm content id'
    case 'arw': return 'an Arweave record is a transaction id of 43 characters'
    case 'magnet': return 'a torrent record is an info-hash, bare or in a magnet link'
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
  const made = contentOf(recordType, value)
  const identity = made === undefined ? undefined : recordIdentity(made)
  if (made === undefined || identity === undefined) return refusalOf(recordType, value)
  return { pointer: made, name: identity.slice(identity.indexOf(':') + 1), identity }
}

/**
 * The key a typed address names, as a name's record that names one is: the key, as the address spells it (`via: 'address'`), and that record. Undefined for an address that is not a key (a content id
 * names content, a DNS name is read through its DNSLink, a word names none) or whose claim says its addresses are of another record type than a key's. One test for the walk and for whoever asks
 * whether an address is a key of the claim's identity.
 */
export function keyRecordOf (claim: SchemeClaim, name: string): { readonly key: string, readonly record: NameRecord } | undefined {
  const pointer = claim.identity === undefined ? undefined : keyOf(claim.identity, name)
  if (pointer?.kind !== 'key') return undefined
  return { key: pointer.key, record: { type: 'contenthash', pointer, provenance: { via: 'address' } } }
}

/**
 * The record `name` is when it is written after a scheme whose claim says its addresses name content of the type the DNS name's value names: a pointer for the host to look up,
 * `provenance` DNS. Undefined for any other name (a content id, a key, a name the browser serves itself), and for a claim whose addresses are of another type or of none,
 * which the integration's own refusal answers as before.
 */
export function dnsRecordOf (addresses: Pick<ProtocolAddresses, 'servedName'>, claim: Pick<SchemeClaim, 'identity'>, name: string): NameRecord | undefined {
  const domain = dnsName(name)
  if (domain === undefined || claim.identity === undefined || addresses.servedName(domain) !== undefined || !readsDnsNames(claim.identity)) return undefined
  return { type: 'contenthash', pointer: { kind: 'dnslink', type: claim.identity, domain }, provenance: { via: 'dns', domain } }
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

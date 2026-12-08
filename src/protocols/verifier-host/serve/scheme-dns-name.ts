// A typed address of a claimed scheme whose name is a DNS name, such as `<scheme>://docs.example`. A row is never asked about a DNS name: the browser reads what the name
// publishes (its DNSLink value, through the host's own lookup and the route the load is on), so the address is the record the name leaves for that lookup, loaded through the rows
// of the record's type exactly as a name's record is (`scheme-row.ts`). Decided from the claim's record type and the record's own, never from a scheme or an integration.

import { dnsName } from '../../resolution/dns-name.js'
import type { NameRecord } from '../../resolution/records.js'
import { recordTypeOf } from '../../resolution/walk.js'
import type { ProtocolAddresses } from '../../address.js'
import type { SchemeClaim } from '../../scheme-claims.js'

/**
 * What the host reads of a DNS name for a load of a claimed scheme `scheme`: the records the name publishes, one per usable DNSLink value in the order the values sort and the name's own DDOC
 * record after them, which the walk tries in turn. It throws what the lookup says (`unavailable` when DNS fails, `not-found` when the name publishes no value) and reads nothing for a load the
 * integration of `scheme` may not serve.
 */
export type DnsRecordsOf = (domain: string, signal: AbortSignal, scheme: string) => Promise<NameRecord[]>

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

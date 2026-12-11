// A typed address of a claimed scheme whose name is a DNS name, such as `<scheme>://docs.example`. A row is never asked about a DNS name: the browser reads what the name
// publishes (its DNSLink value, through the host's own lookup and the route the load is on), so the address is the record the name leaves for that lookup (`dnsRecordOf`, in
// `../typed-address.ts`), loaded through the rows of the record's type exactly as a name's record is (`scheme-row.ts`). Decided from the claim's record type and the record's own, never from a scheme or an integration.

import { dnsNameOf } from '../../resolution/record-address.js'
import type { NameRecord } from '../../resolution/records.js'
import type { DnsRecordsOf } from './scheme-mount.js'

/**
 * A typed DNS name's record as the records its values are: one per usable DNSLink value and the name's DDOC record, so the walk tries each value in the order they sort and a value that serves
 * nothing hands it on to the next. The record itself when the table reads no DNS name (`read` absent) or the record holds a value already.
 */
export async function valuesOfDnsName (named: NameRecord, scheme: string, signal: AbortSignal, read: DnsRecordsOf | undefined): Promise<readonly NameRecord[]> {
  const domain = dnsNameOf(named)
  return read === undefined || domain === undefined ? [named] : await read(domain, signal, scheme)
}

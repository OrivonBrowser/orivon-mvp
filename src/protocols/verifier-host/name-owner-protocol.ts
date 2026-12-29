// What the verifier host says of who publishes a site and of what a name lists: for a `.eth` name, who controls it and the account it is paid to;
// for a DNS name, the DNSLink values DNS gives; for a name, the records it lists. The longest key an answer may carry and the shape of the answers.
// `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.
import { RECORD_TYPES } from '../../standards/record-types/index.js'
import type { TunnelRoute } from './protocol.js'

/** The longest key a name's pointer may carry. */
export const MAX_POINTER_KEY = 128

/** The DNSLink values a domain publishes, as DNS says them: sorted, each of the form of a DNSLink value, and never proven, since nobody checks a DNS answer. */
export interface DnslinkValuesAnswer {
  readonly values: readonly string[]
}

/** What the shell asks the host of a site's publisher. */
export type PublisherRequest =
  /** The DNSLink values `_dnslink.<domain>` publishes, as DNS says them and unproven: what the shell records of the publisher of a site that a DNS name leads to. */
  | { readonly kind: 'dnslink-values', readonly domain: string, readonly route?: TunnelRoute }

/** The record types a name lists beside its owner's default: the text records of every record type, and a bundle's hash. `link` is only shown, and the contenthash is the default. */
export const LISTED_RECORD_TYPES: readonly string[] = [...RECORD_TYPES.map((definition) => definition.recordType), 'ddoc']
export type ListedRecordType = string

/** A name's records as `NAMES_0_1` answers them: values are written as an address is (`<protocol>://<value>`), and a record this build cannot read is left out. */
export interface NameRecordsAnswer {
  /** The contenthash, with the protocol word of the form it is written in; null when the name has none this build can read. */
  readonly ownerDefault: { readonly type: string, readonly value: string } | null
  readonly records: readonly { readonly type: ListedRecordType, readonly value: string }[]
  /** Who answered and whether it checked its answer; the weakest of the records', and unproven for a name with none. */
  readonly provenance: { readonly by: string, readonly proven: boolean, readonly block?: number }
}

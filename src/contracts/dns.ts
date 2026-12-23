// What `orivon.net.resolve` asks and answers. The method lives in
// ./capability-api.ts, which re-exports these types.

/** A record type by the name DNS gives it, or by its number (RFC 1035's TYPE, 1 to 65535). */
export type DnsRecordType =
  | 'A' | 'AAAA' | 'CAA' | 'CNAME' | 'DNSKEY' | 'DS' | 'HTTPS' | 'MX' | 'NAPTR' | 'NS' | 'PTR' | 'SOA' | 'SRV' | 'SVCB' | 'TLSA' | 'TXT'
  | (number & {})

/** `orivon.net.resolve`'s argument. */
export interface ResolveOptions {
  readonly hostname: string
  readonly type: DnsRecordType
  /** Abandons the question: `ConnectOptions.signal`'s meaning (./net-options.js). */
  readonly signal?: AbortSignal
}

/**
 * One record of an answer. A question's answer may hold records of another
 * type than the one asked: an alias (`CNAME`) comes before the records of the
 * name it leads to.
 */
export interface DnsRecord {
  /** The name the record belongs to, in lower case and without a final dot. A byte that is no printable ASCII character, and a dot or backslash inside a label, is written as DNS text writes it (`\DDD`, `\.`, `\\`). */
  readonly name: string
  /** The record's type as a number: 15 for `MX`. */
  readonly type: number
  /** How long the answer may be kept, in seconds. */
  readonly ttl: number
  /**
   * The record's data exactly as DNS carries it (RDATA), with every domain
   * name in it written in full: the message's name compression, which means
   * nothing outside the message, is undone.
   */
  readonly data: Uint8Array
}

// The address records of a name resolver's answer (`ipv4` and `ipv6` of NAMES_0_3) and the check an address passes before it is dialled.
// Pure: nothing here reads a reply's meaning or dials anything.

import { canonicalAddress, isPublicUnicast } from '../../broker/policy/address.js'

/** The record types that name a server by its address. */
export const ADDRESS_RECORD_TYPES = ['ipv4', 'ipv6'] as const
export type AddressRecordType = (typeof ADDRESS_RECORD_TYPES)[number]

/** Records read from one answer; the standard's own limit on the records of one answer. */
export const MAX_ADDRESS_RECORDS = 16

export interface AddressRecord {
  readonly type: AddressRecordType
  /** The address in its one spelling, which is what is dialled. */
  readonly address: string
}

const IPV6_CHARACTERS = /^[0-9A-Fa-f:.]+$/

/**
 * The text of an `ipv4` record: four decimal numbers of up to 255 with no leading zero. The address is not changed, so `canonicalAddress`
 * agreeing with the text rules out the forms an address can be written in that Node would look up as a name (`2130706433`, `0x7f.1`).
 */
export function ipv4Text (value: unknown): string | undefined {
  if (typeof value !== 'string' || value.includes(':')) return undefined
  return canonicalAddress(value) === value ? value : undefined
}

/**
 * The text of an `ipv6` record as RFC 4291 writes an address, given in its compressed lower-case form so that every spelling of an address is one:
 * no brackets, no zone, no spaces, no prefix length, and a dotted quad only as the last part.
 */
export function ipv6Text (value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.includes(':') || !IPV6_CHARACTERS.test(value)) return undefined
  return canonicalAddress(value) ?? undefined
}

/**
 * Whether an address may be dialled from a name that is not on this computer's network: written as an `ipv4` or `ipv6` record is, and an ordinary
 * address of the internet. Loopback, private, link-local, shared, unspecified, multicast, broadcast, documentation and benchmark ranges are refused, in
 * the forms an IPv4 address is written inside an IPv6 one as in their own. This is the check a DNS answer passes (`isPublicUnicast`, with the one table of
 * ranges security-model.md T12 rests on); anything that is not an address as the records write one is refused rather than read.
 */
export function isPublicAddress (address: unknown): boolean {
  if (ipv4Text(address) === undefined && ipv6Text(address) === undefined) return false
  return isPublicUnicast(address as string)
}

/**
 * The addresses an answer's records carry: the first `MAX_ADDRESS_RECORDS` records are read and a record that is not an `ipv4` or `ipv6` record with a
 * valid address is left out, so one bad record never costs the ones beside it. An address given twice is held once.
 */
export function addressRecordsOf (records: unknown): AddressRecord[] {
  if (!Array.isArray(records)) return []
  const found: AddressRecord[] = []
  const seen = new Set<string>()
  // Counted before any is read: a reply of thousands costs the same as one of sixteen.
  for (const item of (records as readonly unknown[]).slice(0, MAX_ADDRESS_RECORDS)) {
    if (typeof item !== 'object' || item === null || !Object.hasOwn(item, 'type') || !Object.hasOwn(item, 'value')) continue
    const { type, value } = item as { readonly type: unknown, readonly value: unknown }
    const address = type === 'ipv4' ? ipv4Text(value) : type === 'ipv6' ? ipv6Text(value) : undefined
    if (address === undefined || seen.has(address)) continue
    seen.add(address)
    found.push({ type: type as AddressRecordType, address })
  }
  return found
}

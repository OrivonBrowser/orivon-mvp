// The top-level domains a proxy or a tunnel integration is found to resolve: what the record holds and the operations over it. Pure: the facts that keep a domain
// from being found (the root zone, the reserved names, a protocol that serves it, a name resolver that claims it) are handed in, and nothing here knows how a domain
// is found, where the record is kept or who reads it. A domain is the carrier's own: a name under it is looked up by that proxy, and by none other.

import { rootZoneHolds } from './reserved-names.js'
import { topLevelDomainOf } from './name-router.js'
import { isDnsLabel } from './resolution/dns-name.js'

/** Who resolves the domain: the person's own SOCKS5 proxy at `address` (`host:port`, as `src/main/route/found-domains-service.ts` writes it), or the tunnel integration `principal`. */
export type FoundCarrier =
  | { readonly kind: 'socks5', readonly address: string }
  | { readonly kind: 'integration', readonly principal: string }

export type FoundState = 'on' | 'off'

/** One found domain. `domain` is a namespace (`.tunnelled`, lower case); at most one record holds a domain. */
export interface FoundDomain {
  readonly domain: string
  readonly carrier: FoundCarrier
  /** Milliseconds since the epoch. */
  readonly foundAt: number
  /** `off`: a name under the domain opens nowhere, the carrier included. */
  readonly state: FoundState
}

/** What keeps a domain from being found. Each answers for a domain in namespace form; the caller reads the facts as they stand when it asks. */
export interface FoundFacts {
  /** A special-use name, the address suffix or a two-letter label ISO 3166-1 holds (`isReservedNamespace` in `src/integrations/reserved.ts`). */
  readonly reserved: (domain: string) => boolean
  /** A built-in protocol serves it (the descriptors' `topLevelDomains`): `.eth` is not in the root zone, and its protocol answers it. */
  readonly served: (domain: string) => boolean
  /** An installed name resolver has a group for it. */
  readonly claimed: (domain: string) => boolean
}

/** The most domains the record holds: a proxy answers for whatever it is asked, so a list that grows without bound would be its to fill. A full record refuses a new domain until the person forgets one. */
export const MAX_FOUND_DOMAINS = 64
const MAX_CARRIER_TEXT = 600

/** `text` as a namespace (`.tunnelled`, lower case) when it is a top-level domain's label, with or without its dot; undefined for anything else. */
export function namespaceOf (text: string): string | undefined {
  if (typeof text !== 'string') return undefined
  const label = (text.startsWith('.') ? text.slice(1) : text).toLowerCase()
  return isDnsLabel(label) && /^[a-z]/.test(label) ? `.${label}` : undefined
}

/** Whether `domain` may be found: a top-level domain no DNS, no reserved name, no protocol and no name resolver already answers. */
export function mayBeFound (domain: string, facts: FoundFacts): boolean {
  const name = namespaceOf(domain)
  return name !== undefined && !rootZoneHolds(name) && !facts.reserved(name) && !facts.served(name) && !facts.claimed(name)
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_CARRIER_TEXT

/** Whether `value` is a carrier of the shape this build writes. */
export function isFoundCarrier (value: unknown): value is FoundCarrier {
  if (typeof value !== 'object' || value === null) return false
  const carrier = value as Record<string, unknown>
  if (carrier['kind'] === 'socks5') return text(carrier['address'])
  return carrier['kind'] === 'integration' && text(carrier['principal']) && String(carrier['principal']).startsWith('integration:')
}

/** The record `value` holds when it is one of this build's, else undefined. A carrier or a state of a shape this build does not know is no record: nothing here acts for it. */
export function readFound (value: unknown): FoundDomain | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const entry = value as Record<string, unknown>
  const domain = typeof entry['domain'] === 'string' ? namespaceOf(entry['domain']) : undefined
  const { carrier, foundAt, state } = entry
  if (domain === undefined || domain !== entry['domain'] || !isFoundCarrier(carrier)) return undefined
  if (typeof foundAt !== 'number' || !Number.isFinite(foundAt) || foundAt < 0 || (state !== 'on' && state !== 'off')) return undefined
  return { domain, carrier: carrier.kind === 'socks5' ? { kind: 'socks5', address: carrier.address } : { kind: 'integration', principal: carrier.principal }, foundAt, state }
}

export const sameCarrier = (a: FoundCarrier, b: FoundCarrier): boolean =>
  a.kind === 'socks5' ? b.kind === 'socks5' && a.address === b.address : b.kind === 'integration' && a.principal === b.principal

export type RecordRefusal = 'unfit' | 'known' | 'full' | 'carrier'

export type RecordResult =
  | { readonly ok: true, readonly list: readonly FoundDomain[], readonly entry: FoundDomain }
  | { readonly ok: false, readonly reason: RecordRefusal }

/** Records `domain` as found for `carrier`, `on`. Refused when it may not be found, when a record holds it already (for any carrier), when the record is full or when the carrier is not one. */
export function recordFound (list: readonly FoundDomain[], found: { readonly domain: string, readonly carrier: FoundCarrier, readonly foundAt: number }, facts: FoundFacts): RecordResult {
  const domain = namespaceOf(found.domain)
  if (domain === undefined || !mayBeFound(domain, facts)) return { ok: false, reason: 'unfit' }
  if (!isFoundCarrier(found.carrier)) return { ok: false, reason: 'carrier' }
  if (list.some((entry) => entry.domain === domain)) return { ok: false, reason: 'known' }
  if (list.length >= MAX_FOUND_DOMAINS) return { ok: false, reason: 'full' }
  const entry = readFound({ domain, carrier: found.carrier, foundAt: found.foundAt, state: 'on' })
  return entry === undefined ? { ok: false, reason: 'carrier' } : { ok: true, list: [...list, entry], entry }
}

/** The list without `domain`. */
export const forgetFound = (list: readonly FoundDomain[], domain: string): readonly FoundDomain[] => list.filter((entry) => entry.domain !== namespaceOf(domain))

/** The list with the state of `domain` set; the same list when none holds it or it is as asked. */
export function setFoundState (list: readonly FoundDomain[], domain: string, state: FoundState): readonly FoundDomain[] {
  const name = namespaceOf(domain)
  return list.some((entry) => entry.domain === name && entry.state !== state) ? list.map((entry) => entry.domain === name ? { ...entry, state } : entry) : list
}

/** The list without the domains found for `carrier`. */
export const forgetCarrier = (list: readonly FoundDomain[], carrier: FoundCarrier): readonly FoundDomain[] => list.filter((entry) => !sameCarrier(entry.carrier, carrier))

/** The record of the top-level domain `host` is a name under, read as the name router reads a host; undefined for an address, a single label and a host under no found domain. */
export function foundFor (list: readonly FoundDomain[], host: string): FoundDomain | undefined {
  const tld = topLevelDomainOf(host)
  return tld === undefined ? undefined : list.find((entry) => entry.domain === `.${tld}`)
}

/** The id of the engine row the name router is given for a found domain. */
export const foundRowId = (domain: string): string => `found:${domain}`

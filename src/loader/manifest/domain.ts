// `Manifest.domain` (contracts/manifest.ts carries the meaning): the one ENS name or DNS
// host an app names as its home, and `Manifest.otherDomains`: the other names that serve
// the same content. The grammar is the host spelling a URL gives, so the shell compares
// it to an origin's host as a plain string.

import { describeValue, isAny, reject } from './manifest.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { MAX_DNS_NAME, MAX_NAME_LABELS, nameRefusal } from '../../standards/dns-name.js'

/** How many other names a manifest may list. */
export const MAX_OTHER_DOMAINS = 15

/** What the one name rule's refusal says to the author of a manifest. */
function domainRejection (domain: string): string | null {
  const refusal = nameRefusal(domain)
  if (refusal === undefined) return null
  switch (refusal.why) {
    case 'length': return `must be 1 to ${String(MAX_DNS_NAME)} characters`
    case 'host': return 'is not a host name'
    case 'spelling': return 'must be a bare host name in lower case, with no scheme, port, path, user or trailing dot'
    case 'labels': return `must be two to ${String(MAX_NAME_LABELS)} labels of letters, digits and inner hyphens, 63 characters at most each`
    case 'number': return 'must end in a top-level domain that starts with a letter, so no IP address is a name'
    case 'reserved': return `must not end in .${refusal.top}, a top-level domain kept for special use`
  }
}

/** Absent is legal and left out of the manifest; a present value must be a valid host. */
export function readDomain (value: Record<string, unknown>): string | undefined {
  const raw = ownProperty(value, 'domain', isAny)
  if (raw === undefined) return undefined
  if (typeof raw !== 'string') reject(`domain must be a string, got ${describeValue(raw)}`)
  const problem = domainRejection(raw)
  if (problem !== null) reject(`domain ${problem}: ${describeValue(raw)}`)
  return raw
}

/**
 * Absent is legal and left out of the manifest. A present list needs `domain`, holds at most
 * `MAX_OTHER_DOMAINS` hosts that each pass the `domain` rule, and repeats neither `domain` nor
 * one of its own entries.
 */
export function readOtherDomains (value: Record<string, unknown>, domain: string | undefined): readonly string[] | undefined {
  const raw = ownProperty(value, 'otherDomains', isAny)
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) reject(`otherDomains must be an array, got ${describeValue(raw)}`)
  if (domain === undefined) reject('otherDomains needs domain: the other names are names for the content the domain is home to')
  if (raw.length > MAX_OTHER_DOMAINS) reject(`otherDomains has ${raw.length} entries, at most ${MAX_OTHER_DOMAINS} are allowed`)
  const firstIndex = new Map<string, number>()
  const hosts: string[] = []
  raw.forEach((entry: unknown, index) => {
    if (typeof entry !== 'string') reject(`otherDomains[${index}] must be a string, got ${describeValue(entry)}`)
    const problem = domainRejection(entry)
    if (problem !== null) reject(`otherDomains[${index}] ${problem}: ${describeValue(entry)}`)
    if (entry === domain) reject(`otherDomains[${index}] repeats domain: ${describeValue(entry)}`)
    const earlier = firstIndex.get(entry)
    if (earlier !== undefined) reject(`otherDomains[${index}] repeats otherDomains[${earlier}]: ${describeValue(entry)}`)
    firstIndex.set(entry, index)
    hosts.push(entry)
  })
  return hosts
}

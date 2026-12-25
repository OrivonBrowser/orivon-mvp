// Who may ask DNS what (`orivon.net.resolve`, ../../contracts/dns.ts). Pure. It starts from `net.lookup`'s own rule
// (./lookup.ts) over one outbound grant's patterns and adds what DNS needs: service labels in front of a granted
// host, reverse names, and the names that are never asked.

import type { DnsRecordType, Pattern } from '../../contracts/index.js'
import { isPublicUnicast } from './address.js'
import { PRIVATE_SUFFIXES, isAsciiHost, normalizeHost } from './canonical-host.js'
import { parsePattern, hostSpecKind } from './connect-patterns.js'
import { checkLookup } from './lookup.js'

const TYPE_NUMBERS: ReadonlyMap<string, number> = new Map([
  ['A', 1], ['NS', 2], ['CNAME', 5], ['SOA', 6], ['PTR', 12], ['MX', 15], ['TXT', 16], ['AAAA', 28], ['SRV', 33],
  ['NAPTR', 35], ['DS', 43], ['DNSKEY', 48], ['TLSA', 52], ['SVCB', 64], ['HTTPS', 65], ['CAA', 257]
])
const PTR = 12
/** OPT, TKEY, TSIG, IXFR, AXFR, MAILB, MAILA and ANY: none asks for one record set. */
const NOT_A_RECORD_SET: ReadonlySet<number> = new Set([41, 249, 250, 251, 252, 253, 254, 255])
/** A private network's endings, and the ones RFC 6761 reserves for no one. */
const LOCAL_SUFFIXES = [...PRIVATE_SUFFIXES, 'test', 'invalid', 'example']
const MAX_NAME_CHARS = 253
const MAX_LABEL_CHARS = 63

/** The number of a type DNS can be asked for one record set of, or undefined. */
export function typeNumber (type: DnsRecordType | unknown): number | undefined {
  if (typeof type === 'string') return TYPE_NUMBERS.get(type)
  if (typeof type !== 'number' || !Number.isInteger(type) || type < 1 || type > 65_535 || NOT_A_RECORD_SET.has(type)) return undefined
  return type
}

/** The name as it is asked (lower case, no final dot), or undefined for one a question cannot carry. */
export function questionName (hostname: unknown): string | undefined {
  if (typeof hostname !== 'string' || hostname.length > MAX_NAME_CHARS + 1 || !isAsciiHost(hostname)) return undefined
  const name = normalizeHost(hostname)
  if (name.length === 0 || name.length > MAX_NAME_CHARS || /[ \\]/.test(name)) return undefined
  if (!name.split('.').every((label) => label.length > 0 && label.length <= MAX_LABEL_CHARS)) return undefined
  // An address is not a name: asking for one would put it, private or not, to a DNS server.
  if (/^[0-9.]+$/.test(name) || name.includes(':')) return undefined
  return name
}

/** The address a reverse name stands for: undefined outside the reverse trees, `null` for one that names no whole address. */
function reversedAddress (name: string): string | null | undefined {
  const labels = name.split('.')
  const tree = labels.slice(-2).join('.')
  const rest = labels.slice(0, -2)
  if (tree === 'in-addr.arpa') {
    return rest.length === 4 && rest.every((label) => /^(0|[1-9][0-9]{0,2})$/.test(label) && Number(label) <= 255) ? rest.reverse().join('.') : null
  }
  if (tree === 'ip6.arpa') {
    if (rest.length !== 32 || !rest.every((label) => /^[0-9a-f]$/.test(label))) return null
    const hex = rest.reverse().join('')
    return (hex.match(/.{4}/g) ?? []).join(':')
  }
  return undefined
}

/** A name that is never put to a DNS server, and is answered as one that does not exist. */
function keptLocal (name: string): boolean {
  if (!name.includes('.') || name === 'onion' || name.endsWith('.onion')) return true
  if (LOCAL_SUFFIXES.some((suffix) => name === suffix || name.endsWith(`.${suffix}`))) return true
  const address = reversedAddress(name)
  return address !== undefined && (address === null || !isPublicUnicast(address))
}

/** `_mongodb._tcp.db.example.com` is a name of `db.example.com`'s: the labels in front that begin with `_` are dropped. */
function serviceHost (name: string): string {
  const labels = name.split('.')
  while (labels.length > 0 && labels[0]?.startsWith('_') === true) labels.shift()
  return labels.join('.')
}

const holdsAny = (patterns: readonly Pattern[]): boolean =>
  patterns.some((pattern) => { const parsed = parsePattern(pattern); return parsed !== null && hostSpecKind(parsed.host) === 'any-public-unicast' })

/**
 * Whether an alias may lead the question for `asked` to `target`: a name never asked stays one, however it is reached,
 * and a reverse name needs the same wildcard pattern. A reverse zone too small for a label is handed to a name under
 * the asked one's own parent (RFC 2317), which stands for no whole address.
 */
export function mayFollow (patterns: readonly Pattern[], asked: string, target: string, servesName: (hostname: string) => boolean): boolean {
  const address = reversedAddress(target)
  if (address !== undefined) {
    if (!holdsAny(patterns)) return false
    if (address === null && reversedAddress(asked) !== undefined && target.endsWith(asked.slice(asked.indexOf('.')))) return true
  }
  return !keptLocal(target) && !servesName(target)
}

export type QuestionDecision =
  | { readonly allowed: false }
  /** `exists: false`: authorised, but the name is one that is never asked. */
  | { readonly allowed: true, readonly name: string, readonly exists: boolean }

/** `name` comes from `questionName` and `type` from `typeNumber`; `patterns` is one outbound grant's. */
export function checkQuestion (patterns: readonly Pattern[], name: string, type: number, servesName: (hostname: string) => boolean): QuestionDecision {
  const host = serviceHost(name)
  if (!checkLookup(patterns, name).allowed && (host === name || host === '' || !checkLookup(patterns, host).allowed)) return { allowed: false }
  if (type === PTR && reversedAddress(name) !== undefined && !holdsAny(patterns)) return { allowed: false }
  return { allowed: true, name, exists: !keptLocal(name) && !servesName(name) }
}

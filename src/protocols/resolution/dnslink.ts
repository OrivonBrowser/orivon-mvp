// DNSLink: `_dnslink.<domain>` TXT records naming content by namespace. Which namespace is whose record type, and which of them are checked by
// their own spelling, is the record types' data (`dnslinkTypeOf`); nothing here names one. DNS is unauthenticated here, so whatever this returns is
// only ever a pointer "via DNS", never a verified one.

import { DNSLINK_VALUE_TEXT, MAX_DNSLINK_VALUE, RECORD_TYPES, ResolutionError } from './records.js'
import type { NameRecord } from './records.js'
import { parseDdocTxt } from './pointer-text.js'
import { dnslinkTypeOf, readText, readsDnsNames } from '../../standards/record-reading.js'
import { withTimeout } from './timing.js'

/**
 * Answers a TXT query: each record is the list of its strings. A lookup may name `refuses`, the domains whose records it is never asked for because the query would name
 * the domain to a resolver that is not to learn it (a domain found for a proxy): no DNSLink or DDOC record of one is read.
 */
export interface ResolveTxt {
  (name: string, signal: AbortSignal): Promise<string[][]>
  readonly refuses?: (domain: string) => boolean
}

const PREFIX = 'dnslink='

/** The most DNSLink values, or `DDOC=` records, one name is read for. */
export const MAX_DNSLINK_VALUES = 8

/** The text of each TXT record of an answer: its strings joined, which is how DNSLink and DDOC read a record split in 255-byte pieces. */
const textsOf = (records: readonly (readonly string[])[]): string[] => records.map((strings) => strings.join('').trim())

/** Whether the records of the type `dnslinkTypeOf` found name a DNS name: such a type's value is a path (`<namespace><name>`), the one form its text records are also written in. */
const namesDnsNames = (type: string | undefined): boolean => type !== undefined && readsDnsNames(type)

/**
 * The value this build follows for `value`, of the namespace of `type`, in the one spelling every reader gets; undefined when it cannot be followed. A type whose records name a DNS
 * name reads its value as it reads a text record of the form, without the one slash a path may end in: content, a key or a DNS name, never a path inside any of them.
 * A namespace of any other type is checked by `dnslinkTypeOf` when its data marks it `checked`, and taken as written otherwise.
 */
function followed (type: string, value: string): string | undefined {
  if (!namesDnsNames(type)) return value
  const spelled = value.replace(/\/$/, '')
  return readText(type, spelled) === undefined ? undefined : spelled
}

/**
 * Every DNSLink value of `domain`, trimmed, deduplicated and sorted: the one order every resolver of the same answer agrees on,
 * which is a sort and not a priority. At most `MAX_DNSLINK_VALUES` of them, each of the form `DNSLINK_VALUE_TEXT` and of a
 * namespace `dnslinkTypeOf` knows; a value of a type that names DNS names counts only when its text reads (a subpath, a bad
 * content id or a bad name is no value). A value of another form or namespace is no value either, and none counts toward the cap.
 * Throws `unavailable` when DNS fails and `not-found` when no value is left.
 */
export async function dnslinkValues (domain: string, resolveTxt: ResolveTxt, signal: AbortSignal): Promise<string[]> {
  // The query names the domain to a resolver, which is not to learn it.
  if (resolveTxt.refuses?.(domain) === true) throw new ResolutionError('invalid-name', `${domain} is not looked up for DNSLink: the domain was found for a proxy, and only that proxy is asked about its names`)
  let records: string[][]
  try {
    records = await resolveTxt(`_dnslink.${domain}`, signal)
  } catch (error) {
    throw new ResolutionError('unavailable', `DNSLink for ${domain}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const sorted = [...new Set(textsOf(records)
    .filter((text) => text.startsWith(PREFIX))
    .map((text) => text.slice(PREFIX.length).trim())
    .filter((value) => DNSLINK_VALUE_TEXT.test(value)))]
    .sort()
  const values: string[] = []
  for (const raw of sorted) {
    const type = dnslinkTypeOf(raw)
    const value = type === undefined ? undefined : followed(type, raw)
    if (value === undefined || values.includes(value)) continue
    values.push(value)
    if (values.length === MAX_DNSLINK_VALUES) break
  }
  if (values.length === 0) throw new ResolutionError('not-found', `${domain} publishes no DNSLink`)
  return values
}

/**
 * The DNSLink value a pointer hop follows: the first value of `dnslinkValues` whose type names DNS names (a hop that names a DNS name is
 * read through the type that names it), so every resolver of the same answer picks the same one.
 */
export async function resolveDnslink (domain: string, resolveTxt: ResolveTxt, signal: AbortSignal): Promise<string> {
  const first = (await dnslinkValues(domain, resolveTxt, signal)).find((value) => namesDnsNames(dnslinkTypeOf(value)))
  if (first === undefined) throw new ResolutionError('not-found', `${domain} publishes no DNSLink`)
  return first
}

/**
 * The `DDOC=<version>/<hash>` record on the domain itself, where Native DDOC publishes it (not at `_dnslink.<domain>`): the
 * one with the highest version, the first in sort order on a tie. Nothing is ever thrown: a failed lookup, an error status, an
 * empty answer and no valid value all give undefined, because a check that cannot be made must not stop a name from loading.
 */
export async function ddocTxtOf (domain: string, resolveTxt: ResolveTxt, signal: AbortSignal): Promise<{ readonly version: number, readonly bundleHash: string } | undefined> {
  // The same query as the DNSLink one would name the domain to a resolver that is not to learn it.
  if (resolveTxt.refuses?.(domain) === true) return undefined
  let records: string[][]
  try {
    records = await resolveTxt(domain, signal)
  } catch {
    return undefined
  }
  const found = [...new Set(textsOf(records).filter((text) => text.length <= MAX_DNSLINK_VALUE))]
    .sort()
    .flatMap((text) => parseDdocTxt(text) ?? [])
    .slice(0, MAX_DNSLINK_VALUES)
  return found.reduce<(typeof found)[number] | undefined>((best, next) => best === undefined || next.version > best.version ? next : best, undefined)
}

/** The record type whose records name a DNS name: the type of the pointer a DNSLink value is read through. */
const DNS_TYPE = RECORD_TYPES.find(readsDnsNames)

/** How long a name waits for its `DDOC=` record after its DNSLink values have answered: the record is a check, and never holds a load. */
export const DDOC_TXT_GRACE_MS = 1000

/**
 * One record per usable DNSLink value of `domain`, in the order the values sort: the first value of the type that names DNS names is the
 * Site Owner Default, and every other value is a record of its own type. A `DDOC=` record on the domain follows them.
 */
export async function dnslinkRecords (domain: string, resolveTxt: ResolveTxt, signal: AbortSignal): Promise<NameRecord[]> {
  const lookups = new AbortController()
  const together = AbortSignal.any([signal, lookups.signal])
  try {
    const values = dnslinkValues(domain, resolveTxt, together)
    const ddoc = ddocTxtOf(domain, resolveTxt, together)
    const usable = (await values).flatMap((value) => {
      const word = dnslinkTypeOf(value)
      const type = RECORD_TYPES.find((known) => known === word)
      return type === undefined ? [] : [{ value, type }]
    })
    if (usable.length === 0 || DNS_TYPE === undefined) throw new ResolutionError('not-found', `${domain} publishes no DNSLink`)
    const firstDefault = usable.findIndex((entry) => namesDnsNames(entry.type))
    const records: NameRecord[] = usable.map(({ value, type }, index): NameRecord => ({
      type: index === firstDefault ? 'contenthash' : type,
      key: 'dnslink',
      pointer: { kind: 'dnslink', type: DNS_TYPE, domain, target: value },
      provenance: { via: 'address' }
    }))
    // The lookup never rejects: only the wait for it can, and then the name goes on without it.
    const anchor = await withTimeout(ddoc, DDOC_TXT_GRACE_MS, 'the DDOC record').catch(() => undefined)
    return anchor === undefined ? records : [...records, { type: 'ddoc', key: 'ddoc-txt', pointer: { kind: 'ddoc-root', bundleHash: anchor.bundleHash }, provenance: { via: 'dns', domain } }]
  } finally {
    lookups.abort()
  }
}

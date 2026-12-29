// The block list a Web3 Score provider publishes, read as docs/architecture/web3-score-provider.md section Block lists
// defines it, and the matcher that holds several of them. Pure: fetching is ../main/browsing/score-filter-lists.ts's job
// and cancelling a request ../main/sessions/score-filter-gate.ts's.

import { SCORE_STANDARD } from './score-provider.js'

export const FILTERS_SUBJECT = 'filters'
export const FILTERS_FILE = 'filters.json'
/** The most rules one provider's list may hold; a list past it is not used at all. */
export const MAX_FILTER_RULES = 20_000
export const FILTER_KINDS = ['tracker', 'ad', 'malicious-script'] as const
export type FilterKind = typeof FILTER_KINDS[number]
export const FILTER_MATCHES = ['host-suffix', 'url-prefix'] as const
export type FilterMatch = typeof FILTER_MATCHES[number]

export interface FilterRule {
  readonly match: FilterMatch
  /** A host name for `host-suffix`; for `url-prefix` the address as `new URL` writes it, so a bare host ends in `/`. */
  readonly value: string
  readonly kind: FilterKind
  readonly note: string | undefined
}

export interface ScoreFilters {
  /** The day the provider says the list was last changed. */
  readonly updated: string
  readonly rules: readonly FilterRule[]
  /** Rules of a `match` or `kind` this client does not know: read past, never matched. */
  readonly skipped: number
}

export type FiltersParse =
  | { readonly kind: 'ok', readonly filters: ScoreFilters }
  | { readonly kind: 'malformed', readonly reason: string }

const DATE = /^\d{4}-\d{2}-\d{2}$/
const MAX_NOTE = 300
const MAX_HOST = 253
const MAX_PREFIX = 2048
/** Two or more labels of a-z, 0-9 and "-", none starting or ending with "-". */
const HOST_NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isMatch = (text: string): text is FilterMatch => (FILTER_MATCHES as readonly string[]).includes(text)
const isKind = (text: string): text is FilterKind => (FILTER_KINDS as readonly string[]).includes(text)

/** A host name of two or more labels whose last label is not all digits, which keeps a piece of an IPv4 address out. */
function hostSuffixOf (text: string): string | undefined {
  const host = text.replace(/[A-Z]+/g, (capitals) => capitals.toLowerCase())
  return host.length <= MAX_HOST && HOST_NAME.test(host) && !/\.[0-9]+$/.test(host) ? host : undefined
}

/** An `http` or `https` address with a host, no credentials and no fragment, in the form `new URL` writes it. */
function urlPrefixOf (text: string): string | undefined {
  // `new URL` repairs what a prefix must not: surrounding white space, a backslash, an extra slash before the host.
  if (text.length > MAX_PREFIX || text.includes('#') || !/^https?:\/\/[^/\\\s]\S*$/i.test(text)) return undefined
  try {
    const url = new URL(text)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.hostname === '' || url.username !== '' || url.password !== '') return undefined
    return url.href
  } catch {
    return undefined
  }
}

/** One rule, `null` when it breaks the standard, `undefined` when it is of a kind or a match this client does not know. */
function parseRule (item: unknown): FilterRule | undefined | null {
  if (!isFields(item)) return null
  const { match, value, kind } = item
  const note = item['note']
  if (typeof match !== 'string' || typeof value !== 'string' || typeof kind !== 'string') return null
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_NOTE)) return null
  if (!isMatch(match) || !isKind(kind)) return undefined
  const checked = match === 'host-suffix' ? hostSuffixOf(value) : urlPrefixOf(value)
  return checked === undefined ? null : { match, value: checked, kind, note }
}

/**
 * A provider's `filters.json`. A file that breaks the standard, or lists more than MAX_FILTER_RULES, is not used at all: a
 * list read in part would block by a rule the provider did not mean to stand alone. A rule of a `match` or `kind` added
 * later is read past, so an older client never rejects the file, and never blocks by a rule it cannot read.
 */
export function parseFilters (file: unknown): FiltersParse {
  if (!isFields(file) || file['standard'] !== SCORE_STANDARD) return { kind: 'malformed', reason: `not an ${SCORE_STANDARD} file` }
  if (file['subject'] !== FILTERS_SUBJECT) return { kind: 'malformed', reason: `its subject is not ${FILTERS_SUBJECT}` }
  const updated = file['updated']
  if (typeof updated !== 'string' || !DATE.test(updated) || Number.isNaN(Date.parse(updated))) return { kind: 'malformed', reason: 'it gives no date it was updated' }
  const listed = file['rules']
  if (!Array.isArray(listed)) return { kind: 'malformed', reason: 'it lists no rules' }
  if (listed.length > MAX_FILTER_RULES) return { kind: 'malformed', reason: `it lists more than ${String(MAX_FILTER_RULES)} rules` }
  const rules: FilterRule[] = []
  let skipped = 0
  for (const [index, item] of listed.entries()) {
    const rule = parseRule(item)
    if (rule === null) return { kind: 'malformed', reason: `rule ${String(index + 1)} breaks the standard` }
    if (rule === undefined) skipped += 1
    else rules.push(rule)
  }
  return { kind: 'ok', filters: { updated, rules, skipped } }
}

export interface FilterHit {
  readonly kind: FilterKind
  readonly match: FilterMatch
}

/** The rule that matches an address, or undefined. */
export type FilterMatcher = (address: string) => FilterHit | undefined

export const NO_FILTERS: FilterMatcher = () => undefined

/** Each suffix with the kind of its first rule, and each host's address prefixes. */
interface Index {
  readonly suffixes: Map<string, FilterKind>
  readonly prefixes: Map<string, Array<{ readonly prefix: string, readonly kind: FilterKind }>>
}

function indexOf (lists: readonly ScoreFilters[]): Index {
  const suffixes = new Map<string, FilterKind>()
  const prefixes = new Map<string, Array<{ prefix: string, kind: FilterKind }>>()
  for (const list of lists) {
    for (const rule of list.rules) {
      if (rule.match === 'host-suffix') {
        if (!suffixes.has(rule.value)) suffixes.set(rule.value, rule.kind)
        continue
      }
      // `urlPrefixOf` has checked the address: the host that keys it is the one a request to it names.
      const host = new URL(rule.value).host
      const forHost = prefixes.get(host)
      if (forHost === undefined) prefixes.set(host, [{ prefix: rule.value, kind: rule.kind }])
      else forHost.push({ prefix: rule.value, kind: rule.kind })
    }
  }
  return { suffixes, prefixes }
}

/**
 * A matcher over the rules of every list in `lists`: an address matches when its host is a `host-suffix` rule's name or ends
 * in `.` and that name, or when it begins with a `url-prefix` rule's address. The first list to match names the kind. Cost
 * per address is one parse, one lookup for each label of its host, and the prefixes of its own host.
 */
export function filterMatcher (lists: readonly ScoreFilters[]): FilterMatcher {
  if (lists.every((list) => list.rules.length === 0)) return NO_FILTERS
  const { suffixes, prefixes } = indexOf(lists)
  return (address) => {
    let url: URL
    try {
      url = new URL(address)
    } catch {
      return undefined
    }
    const labels = url.hostname.replace(/\.$/, '').split('.')
    for (let from = 0; from < labels.length - 1; from++) {
      const kind = suffixes.get(labels.slice(from).join('.'))
      if (kind !== undefined) return { kind, match: 'host-suffix' }
    }
    const forHost = prefixes.get(url.host)
    const found = forHost?.find((entry) => url.href.startsWith(entry.prefix))
    return found === undefined ? undefined : { kind: found.kind, match: 'url-prefix' }
  }
}

/**
 * The lists to match by: those of the providers that are on, in the person's order, whose block list the person has not
 * turned off, and of which the browser holds a list. `off` holds the ids of the providers whose switch is off.
 */
export function listsInUse (providers: readonly { readonly id: string }[], held: ReadonlyMap<string, ScoreFilters>, off: ReadonlySet<string>): ScoreFilters[] {
  return providers.flatMap((provider) => {
    const list = off.has(provider.id) ? undefined : held.get(provider.id)
    return list === undefined ? [] : [list]
  })
}

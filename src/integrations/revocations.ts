// The revocation list: what Orivon can switch off in the browser of anyone, as plain data. A list names integrations by
// the hash of their declaration or module, by the site that offers them, or by the standard code they define. It
// complements review and never replaces it (docs/architecture/integrations.md, section The kill switch).

import type { Integration } from '../contracts/index.js'
import { originFromUrl } from '../broker/policy/origin.js'
import { parseStandardCode } from '../broker/policy/standard-code.js'
import type { IntegrationEntry } from './registry-model.js'
import { isReservedCode } from './reserved.js'

export const REVOCATION_FORMAT = 'orivon-revocations/1'
export const MAX_REVOCATION_ENTRIES = 4096
/** Short enough that a list of the most entries stays under a megabyte (`MAX_REVOCATION_BYTES`). */
export const MAX_REASON_LENGTH = 100
export const MAX_VALUE_LENGTH = 100
export const MAX_REVOCATION_BYTES = 1024 * 1024
/** A list issued later than this beyond now is refused: its date would outrank every list issued after it. */
export const MAX_ISSUED_AHEAD_MS = 24 * 60 * 60 * 1000

export const REVOCATION_KINDS = ['hash', 'origin', 'code'] as const
export type RevocationKind = typeof REVOCATION_KINDS[number]

export interface RevocationEntry {
  readonly kind: RevocationKind
  /** A SHA-256 in lower-case hexadecimal, a canonical web origin, or a standard code. */
  readonly value: string
  /** One sentence the person reads. */
  readonly reason: string
}

export interface RevocationList {
  /** When the list was issued, in milliseconds since the epoch. The newer list wins. */
  readonly issued: number
  readonly entries: readonly RevocationEntry[]
}

export type RevocationParse =
  | { readonly ok: true, readonly list: RevocationList, readonly dropped: number }
  | { readonly ok: false, readonly reason: string }

/** What a list is asked about: the offering site, the hashes of an integration and the code it defines. */
export interface RevocationSubject {
  readonly origin?: string | undefined
  readonly hashes: readonly string[]
  readonly codes: readonly string[]
}

export const EMPTY_REVOCATIONS: RevocationList = { issued: 0, entries: [] }

const SHA256 = /^[0-9a-f]{64}$/
const ISSUED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\x00-\x1f\x7f]/

const isFields = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value)

function valueFits (kind: RevocationKind, value: string): boolean {
  if (value.length === 0 || value.length > MAX_VALUE_LENGTH) return false
  switch (kind) {
    case 'hash': return SHA256.test(value)
    case 'origin': return originFromUrl(value) === value
    case 'code': return parseStandardCode(value) !== null && !isReservedCode(value)
  }
}

function entryOf (raw: unknown): RevocationEntry | undefined {
  if (!isFields(raw)) return undefined
  const { kind, value, reason } = raw
  if (typeof kind !== 'string' || !(REVOCATION_KINDS as readonly string[]).includes(kind) || typeof value !== 'string' || typeof reason !== 'string') return undefined
  const said = reason.trim()
  if (said.length === 0 || said.length > MAX_REASON_LENGTH || CONTROL_CHARACTER.test(said)) return undefined
  return valueFits(kind as RevocationKind, value) ? { kind: kind as RevocationKind, value, reason: said } : undefined
}

/**
 * A list from untrusted JSON. The list is refused whole when it is not this format, carries no date or one ahead of
 * `now`, or holds more than `MAX_REVOCATION_ENTRIES`; an entry that does not hold (a bad value, a missing or long
 * reason, a reserved code, a repeat) is left out and counted, because one bad line must not keep the rest from acting.
 */
export function parseRevocations (raw: unknown, now: number): RevocationParse {
  if (!isFields(raw) || raw['format'] !== REVOCATION_FORMAT) return { ok: false, reason: `it is not an ${REVOCATION_FORMAT} list` }
  const stamp = raw['issued']
  const issued = typeof stamp === 'string' && ISSUED.test(stamp) ? Date.parse(stamp) : Number.NaN
  if (!Number.isFinite(issued)) return { ok: false, reason: 'it has no valid issue date' }
  if (issued > now + MAX_ISSUED_AHEAD_MS) return { ok: false, reason: 'it is dated in the future' }
  const listed = raw['entries']
  if (!Array.isArray(listed)) return { ok: false, reason: 'it has no list of entries' }
  if (listed.length > MAX_REVOCATION_ENTRIES) return { ok: false, reason: `it has more than ${String(MAX_REVOCATION_ENTRIES)} entries` }
  const entries: RevocationEntry[] = []
  const seen = new Set<string>()
  for (const item of listed as unknown[]) {
    const entry = entryOf(item)
    const key = entry === undefined ? '' : `${entry.kind}\n${entry.value}`
    if (entry === undefined || seen.has(key)) continue
    seen.add(key)
    entries.push(entry)
  }
  return { ok: true, list: { issued, entries }, dropped: listed.length - entries.length }
}

/** The list as the file that carries it, which `parseRevocations` reads back. */
export function serializeRevocations (list: RevocationList): string {
  return JSON.stringify({ format: REVOCATION_FORMAT, issued: new Date(list.issued).toISOString(), entries: list.entries })
}

/** The most recently issued of the lists; where two share a date, the earlier argument. */
export function newestRevocations (...lists: readonly (RevocationList | undefined)[]): RevocationList {
  let newest: RevocationList = EMPTY_REVOCATIONS
  for (const list of lists) if (list !== undefined && list.issued > newest.issued) newest = list
  return newest
}

/** A list made quick to ask. */
export interface RevocationIndex {
  readonly list: RevocationList
  /** The reason of the first entry that names the subject, or undefined when none does. */
  reasonFor: (subject: RevocationSubject) => string | undefined
}

export function indexRevocations (list: RevocationList): RevocationIndex {
  const reasons = new Map<string, string>()
  for (const entry of list.entries) {
    const key = `${entry.kind}\n${entry.value}`
    if (!reasons.has(key)) reasons.set(key, entry.reason)
  }
  const reasonOf = (kind: RevocationKind, value: string | undefined): string | undefined => value === undefined ? undefined : reasons.get(`${kind}\n${value}`)
  return {
    list,
    reasonFor: (subject) => {
      for (const hash of subject.hashes) {
        const reason = reasonOf('hash', hash)
        if (reason !== undefined) return reason
      }
      for (const code of subject.codes) {
        const reason = reasonOf('code', code)
        if (reason !== undefined) return reason
      }
      return reasonOf('origin', subject.origin)
    }
  }
}

/** What a declaration is asked about before it is installed: its own hash, the hash of the module it names, the code a standard defines, and its site. */
export function subjectOfDeclaration (declaration: Integration, origin: string | undefined, declarationHash: string): RevocationSubject {
  return {
    origin,
    hashes: [declarationHash, ...(declaration.hash === undefined ? [] : [declaration.hash])],
    codes: declaration.type === 'standard' ? [declaration.code] : []
  }
}

/** What a site itself is asked about: an entry for its origin names all it offers, a widget among it, which has no declaration. */
export const subjectOfSite = (origin: string): RevocationSubject => ({ origin, hashes: [], codes: [] })

/**
 * What a row is asked about: the declaration pinned for it, for a widget its site, or for an extension a site carries the site and the file it was added
 * with (the hash its declaration pinned). Code compiled into the browser has no declaration, so no list names it, and it is switched off
 * in Settings.
 */
export function subjectOfEntry (entry: IntegrationEntry): RevocationSubject | undefined {
  if (entry.carrier !== undefined) return { origin: entry.carrier.origin, hashes: [entry.carrier.hash], codes: [] }
  if (entry.widget !== undefined && entry.origin !== undefined) return subjectOfSite(entry.origin)
  if (entry.declaration === undefined || entry.declarationHash === undefined) return undefined
  return subjectOfDeclaration(entry.declaration, entry.origin, entry.declarationHash)
}

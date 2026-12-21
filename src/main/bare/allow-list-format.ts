// The allow-list of Pear desktop apps: the IPNS keys whose apps may run their Bare worker as a process with no
// question asked, as one JSON file published at one IPNS name, and the copy of it this profile keeps. Pure: no
// `electron`, no I/O. Durable by content, though it sits in `src/main/`, since only the main process reads the list.
import { MAX_ADDRESS_NAME } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { canonicalKey } from '../../protocols/ipfs/names.js'

/**
 * The IPNS key the allow-list is published under, compiled into the build: never a setting, never read from a page.
 * `null` means the build carries no list, so no IPNS origin is listed. A value is an IPNS key (`k51...`), and the
 * list is the file `allowlist.json` served at it.
 */
export const BARE_ALLOW_LIST_IPNS_NAME: string | null = null

export const BARE_ALLOW_LIST_FILE = 'allowlist.json'
export const ALLOW_LIST_FORMAT = 'orivon-bare-allowlist/1'
export const MAX_ALLOW_LIST_BYTES = 64 * 1024
export const MAX_ALLOW_LIST_KEYS = 500
/** How far past now an `issued` date may lie before the list is refused: a clock a day off is not a hostile list. */
const MAX_ISSUED_AHEAD_MS = 24 * 60 * 60_000
/** The most a kept copy may be before it is read: it is written here, never larger than the list it came from. */
const MAX_STORED_BYTES = 2 * MAX_ALLOW_LIST_BYTES

export interface ParsedAllowList {
  /** When the list says it was issued, in milliseconds. */
  readonly issued: number
  /** Each listed key in the one encoding an origin's label uses, none twice. */
  readonly keys: readonly string[]
}

export type AllowListParse =
  | { readonly ok: true, readonly list: ParsedAllowList }
  | { readonly ok: false, readonly reason: string }

const ISSUED = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/

/** An ISO date, or date and time with its zone, in milliseconds; undefined for anything else, `2026-02-30` included, which `Date.parse` would carry into March. */
function issuedAt (text: unknown): number | undefined {
  if (typeof text !== 'string') return undefined
  const match = ISSUED.exec(text)
  if (match === null) return undefined
  const at = Date.parse(text)
  if (Number.isNaN(at)) return undefined
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? at : undefined
}

/** A list of keys, each normalised, or the words for why it is not one. */
function keysOf (listed: unknown): { readonly keys: string[] } | { readonly reason: string } {
  if (!Array.isArray(listed)) return { reason: '`keys` is not a list' }
  if (listed.length > MAX_ALLOW_LIST_KEYS) return { reason: `it lists more than ${String(MAX_ALLOW_LIST_KEYS)} keys` }
  const keys = new Set<string>()
  for (const [index, entry] of listed.entries()) {
    // The name code's parsers are quadratic in what they are given, so a long entry is refused before one is asked.
    const key = typeof entry === 'string' && entry.length <= MAX_ADDRESS_NAME ? canonicalKey(entry) : undefined
    if (key === undefined) return { reason: `entry ${String(index)} is not an IPNS key` }
    if (keys.has(key)) return { reason: `entry ${String(index)} lists a key already listed` }
    keys.add(key)
  }
  return { keys: [...keys] }
}

/** The list a file holds, read as JSON. A list is refused whole: one bad entry says the publisher did not mean the rest. */
export function parseBareAllowList (body: unknown, now: number): AllowListParse {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, reason: 'it is not an object' }
  const file = body as Record<string, unknown>
  if (file['format'] !== ALLOW_LIST_FORMAT) return { ok: false, reason: `its format is not ${ALLOW_LIST_FORMAT}` }
  const issued = issuedAt(file['issued'])
  if (issued === undefined) return { ok: false, reason: '`issued` is not a date' }
  if (issued > now + MAX_ISSUED_AHEAD_MS) return { ok: false, reason: '`issued` is more than a day in the future' }
  const named = keysOf(file['keys'])
  return 'reason' in named ? { ok: false, reason: named.reason } : { ok: true, list: { issued, keys: named.keys } }
}

/** A file's text as the JSON it holds, refused when it is larger than a list may be. */
export function readAllowListText (text: string): { readonly kind: 'ok', readonly body: unknown } | { readonly kind: 'failed', readonly reason: string } {
  if (new TextEncoder().encode(text).byteLength > MAX_ALLOW_LIST_BYTES) return { kind: 'failed', reason: `the list is larger than ${String(MAX_ALLOW_LIST_BYTES / 1024)} KiB` }
  try {
    return { kind: 'ok', body: JSON.parse(text) }
  } catch {
    return { kind: 'failed', reason: 'the list is not JSON' }
  }
}

/** The address of the list's file, in the https form the verifier serves; undefined when `name` is not an IPNS key a host label can hold. */
export function bareAllowListUrl (name: string): string | undefined {
  const key = canonicalKey(name)
  const origin = key === undefined ? undefined : BUILTIN_ADDRESSES.originFor('ipns', key)
  return origin === undefined ? undefined : `${origin}/${BARE_ALLOW_LIST_FILE}`
}

/** The last list that was read, as the profile keeps it. */
export interface StoredAllowList {
  /** When it was read, in milliseconds: the time its 24 hours count from. */
  readonly readAt: number
  readonly issued: number
  readonly keys: readonly string[]
}

const STORED_VERSION = 1

export function serializeStoredAllowList (copy: StoredAllowList): string {
  return JSON.stringify({ version: STORED_VERSION, readAt: copy.readAt, issued: copy.issued, keys: copy.keys })
}

/** The kept copy, or undefined when the text is not one this build wrote: the file is the person's to edit, so every entry is checked as a fresh list's is. */
export function parseStoredAllowList (raw: string): StoredAllowList | undefined {
  if (raw.length > MAX_STORED_BYTES) return undefined
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined
  const file = data as Record<string, unknown>
  const { readAt, issued } = file
  if (file['version'] !== STORED_VERSION || typeof readAt !== 'number' || !Number.isFinite(readAt) || readAt < 0 || typeof issued !== 'number' || !Number.isFinite(issued)) return undefined
  const named = keysOf(file['keys'])
  if ('reason' in named || named.keys.some((key, index) => key !== (file['keys'] as string[])[index])) return undefined
  return { readAt, issued, keys: named.keys }
}

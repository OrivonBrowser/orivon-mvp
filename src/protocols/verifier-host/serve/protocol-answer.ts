// What the browser accepts of the answers of a protocol row. The bytes are the integration's word and Orivon cannot hash them, so what it checks
// is the answer itself: its shape, its bounds, the status and headers it may carry, and that the reads of one answer agree. A rule that breaks is a
// fault of the source (`unverifiable`, a 502 page), never a reason to ask another row. Rationale: README.md's Design notes.

import { MAX_FOLDER_ENTRIES, MAX_FOLDER_NAME } from '../../resolution/folder.js'
import type { FolderEntry } from '../../resolution/folder.js'
import { IDENTITY_TEXT, ResolutionError } from '../../resolution/records.js'
import { MAX_GATHER_READ_BYTES, clipMessage } from '../protocol.js'
import type { ProtocolForm } from '../protocol.js'

/** The most a read may hand back, as the contract bounds it. */
export const MAX_READ_BYTES = MAX_GATHER_READ_BYTES
/** The most one answer may weigh, whether it says its size or not. */
export const MAX_ANSWER_BYTES = 512 * 1024 * 1024
/** The most an answer with no size is held whole: the length is learned by reading it to its end. */
export const MAX_UNSIZED_BYTES = 16 * 1024 * 1024
/** The longest name a protocol may be given as written, and the longest words of a refusal or of a problem. */
export const MAX_NAME = 253
export const MAX_WORDS = 140
const MAX_HEADERS = 32
const MAX_HEADER_NAME = 64
const MAX_HEADER_VALUE = 1024

/** The statuses a provider may answer. 206, 304 and 416 are the core's own, made from offsets. */
export const ALLOWED_STATUSES: ReadonlySet<number> = new Set([200, 204, 301, 302, 303, 307, 308, 400, 401, 403, 404, 405, 410, 429, 451, 500, 501, 502, 503, 504])
export const MOUNT_PROBLEMS = ['not-found', 'unavailable', 'unsupported', 'refused', 'unverifiable'] as const
export type MountProblem = typeof MOUNT_PROBLEMS[number]

const MOUNT_ID = /^[\x21-\x7e]{1,64}$/
/** A version a row names for its mount sits inside the entity tag of the page: printable ASCII, and neither a space nor the quote that ends the tag. */
const VERSION_TEXT = /^[\x21\x23-\x7e]{1,128}$/
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/
const HEADER_VALUE = /^[\x20-\x7e]{0,1024}$/
const MEDIA_TYPE = /^[A-Za-z0-9!#$&^_.+-]{1,127}\/[A-Za-z0-9!#$&^_.+-]{1,127}(?:\s*;[\x20-\x7e]*)?$/
const UNSHOWABLE = /[\p{Cc}\p{Cf}]/u
const ENCODINGS: ReadonlySet<string> = new Set(['gzip', 'br', 'deflate', 'zstd'])
/** Headers taken once, whatever else is done to their value. */
const SINGLE: ReadonlySet<string> = new Set(['content-type', 'content-encoding', 'content-language', 'content-disposition', 'location', 'permissions-policy', 'referrer-policy', 'x-frame-options', 'access-control-allow-origin'])
/** Taken as written once the shape is checked. */
const PASSED = ['content-language', 'content-disposition', 'permissions-policy', 'referrer-policy'] as const

/** A scheme written before `://`, which says the value is meant as an address of a scheme and not as a path. */
const ADDRESS_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//

const fault = (message: string): ResolutionError => new ResolutionError('unverifiable', clipMessage(message), true)

interface Shaped { readonly [key: string]: unknown }
const isObject = (value: unknown): value is Shaped => typeof value === 'object' && value !== null && !Array.isArray(value)
const isSet = (value: unknown): boolean => value !== null && value !== undefined

/** Words the integration says to the person, in one line a screen may show: at most `MAX_WORDS`, with no control or format character. */
function wordsOf (value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_WORDS || UNSHOWABLE.test(value)) throw fault(`it gave ${what} that are not a short line of text`)
  return value
}

export type CanonicalAnswer = { readonly name: string } | { readonly refusal: string }

/** `canonical`: the one spelling of a name, or the words that refuse it. */
export function canonicalOf (value: unknown): CanonicalAnswer {
  if (!isObject(value)) throw fault('it answered canonical in a shape that is not one')
  const { name, refusal } = value
  if (isSet(name) === isSet(refusal)) throw fault('it answered canonical with both a name and a refusal, or with neither')
  if (isSet(refusal)) return { refusal: wordsOf(refusal, 'a refusal') }
  if (typeof name !== 'string' || name === '' || name.length > MAX_NAME) throw fault('it gave a canonical name that is empty, or longer than a name may be')
  return { name }
}

export type MountAnswer =
  | { readonly mountId: string, readonly identity: string | undefined, readonly version?: string }
  | { readonly problem: MountProblem, readonly detail: string | undefined }

/** `mount`: what one page load reads, which version of it the row says that is when the identity does not move with it, or why nothing can be read. */
export function mountOf (value: unknown): MountAnswer {
  if (!isObject(value)) throw fault('it answered a mount in a shape that is not one')
  const { mountId, identity, version, problem, detail } = value
  if (isSet(mountId) === isSet(problem)) throw fault('it answered a mount with both a mount id and a problem, or with neither')
  if (isSet(problem)) {
    if (!(MOUNT_PROBLEMS as readonly unknown[]).includes(problem)) throw fault('it answered a mount with a problem that is not one')
    return { problem: problem as MountProblem, detail: isSet(detail) ? wordsOf(detail, 'a detail') : undefined }
  }
  if (typeof mountId !== 'string' || !MOUNT_ID.test(mountId)) throw fault('it chose a mount id that is not a short word')
  if (isSet(identity) && (typeof identity !== 'string' || !IDENTITY_TEXT.test(identity))) throw fault('it reported an identity that is not text a score provider files content under')
  if (isSet(version) && (typeof version !== 'string' || !VERSION_TEXT.test(version))) throw fault('it named a version that is not printable ASCII of at most 128 characters with no space or quote')
  return { mountId, identity: typeof identity === 'string' ? identity : undefined, ...(typeof version === 'string' ? { version } : {}) }
}

export interface RawHeader { readonly name: string, readonly value: string }

/** What a path is, as a read given a form answers it: a file or a folder, its size when it says (`stat`), and the entries of a folder when it lists (`list`). */
export interface EntryAnswer {
  readonly kind: 'file' | 'folder'
  readonly size: number | undefined
  readonly entries: readonly FolderEntry[] | undefined
  readonly more: boolean | undefined
}

/** One read, as far as the browser takes it: whole and in bounds. */
export interface ReadAnswer {
  readonly status: number
  /** Names in lower case. */
  readonly headers: readonly RawHeader[]
  /** The whole answer's size, or null when the integration does not say. */
  readonly size: number | null
  readonly bytes: Uint8Array
  readonly end: boolean
  /** The bytes are the page that lists a folder, or the redirect to the form of its address that ends in a slash, and not a file's. */
  readonly listing: boolean
  /** Only for a read given a form: what the path is. */
  readonly entry: EntryAnswer | undefined
  /** The row has found a version of what the mount reads that is newer than the one mounted, and keeps it for the next mount. */
  readonly newer: boolean
}

function rawHeadersOf (value: unknown): RawHeader[] {
  if (!Array.isArray(value) || value.length > MAX_HEADERS) throw fault(`it answered with headers that are not a list of at most ${String(MAX_HEADERS)}`)
  return value.map((item: unknown) => {
    const header = isObject(item) ? item : {}
    const { name, value: text } = header
    if (typeof name !== 'string' || !HEADER_NAME.test(name) || name.length > MAX_HEADER_NAME) throw fault('it answered with a header whose name is not a token')
    if (typeof text !== 'string' || !HEADER_VALUE.test(text) || text.length > MAX_HEADER_VALUE) throw fault(`it answered with a ${name.toLowerCase()} header that is not printable ASCII of at most ${String(MAX_HEADER_VALUE)} characters`)
    return { name: name.toLowerCase(), value: text }
  })
}

const ENTRY_KINDS: readonly unknown[] = ['file', 'folder']
const NAME_KINDS: readonly unknown[] = ['file', 'folder', 'other']
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** What a path is, from the `entry` of a read answer: the kind, a size, and up to `MAX_FOLDER_ENTRIES` entries each with a name of at most `MAX_FOLDER_NAME` characters. */
export function entryOf (value: unknown): EntryAnswer {
  if (!isObject(value) || Object.keys(value).some((key) => key !== 'kind' && key !== 'size' && key !== 'entries' && key !== 'more')) throw fault('it answered what a path is in a shape that is not one')
  const { kind, size, entries, more } = value
  if (!ENTRY_KINDS.includes(kind)) throw fault('it said a path is neither a file nor a folder')
  if (isSet(size) && !isCount(size)) throw fault('it gave the size of a path that is not a whole number of bytes')
  if (isSet(more) && typeof more !== 'boolean') throw fault('it said whether a folder has more entries in a shape that is not one')
  let listed: FolderEntry[] | undefined
  if (isSet(entries)) {
    if (!Array.isArray(entries) || entries.length > MAX_FOLDER_ENTRIES) throw fault(`it listed a folder with more than the ${String(MAX_FOLDER_ENTRIES)} entries one answer may hold`)
    listed = entries.map((each: unknown): FolderEntry => {
      if (!isObject(each) || Object.keys(each).some((key) => key !== 'name' && key !== 'kind' && key !== 'size')) throw fault('it listed an entry in a shape that is not one')
      const { name, kind: entryKind, size: entrySize } = each
      if (typeof name !== 'string' || name === '' || name.length > MAX_FOLDER_NAME) throw fault('it listed an entry whose name is empty or longer than a name may be')
      if (!NAME_KINDS.includes(entryKind) || !isCount(entrySize)) throw fault('it listed an entry with a kind or a size that is not one')
      return { name, kind: entryKind as FolderEntry['kind'], size: entrySize }
    })
  }
  return { kind: kind as EntryAnswer['kind'], size: isSet(size) ? size as number : undefined, entries: listed, more: isSet(more) ? more as boolean : undefined }
}

/**
 * `read`: `asked` is what the read asked for, so an answer cannot hand back more. An answer that says `problem` is the source saying that bytes it read fail the check their
 * content is named by: that is thrown as `unverifiable`, whatever else it holds.
 */
export function readOf (value: unknown, asked: { readonly offset: number, readonly length: number, readonly form?: ProtocolForm }): ReadAnswer {
  if (!isObject(value)) throw fault('it answered a read in a shape that is not one')
  const { status, headers, size, bytes, end, listing, entry, newer, problem, detail } = value
  if (isSet(problem)) {
    if (problem !== 'unverifiable') throw fault('it answered a read with a problem that is not one')
    throw new ResolutionError('unverifiable', clipMessage('the source sent bytes that fail the check their content is named by'), true, isSet(detail) ? wordsOf(detail, 'a detail') : undefined)
  }
  if (typeof status !== 'number' || !ALLOWED_STATUSES.has(status)) throw fault(`it answered with a status (${String(status)}) a protocol may not give`)
  if (!(bytes instanceof Uint8Array) || typeof end !== 'boolean') throw fault('it answered a read in a shape that is not one')
  if (isSet(listing) && typeof listing !== 'boolean') throw fault('it said whether a read is the page of a folder in a shape that is not one')
  if (isSet(newer) && typeof newer !== 'boolean') throw fault('it said whether a newer version is found in a shape that is not one')
  if (size !== null && (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > MAX_ANSWER_BYTES)) throw fault(`it gave a size that is not between 0 and ${String(MAX_ANSWER_BYTES)} bytes`)
  if (bytes.length > Math.min(asked.length, MAX_READ_BYTES)) throw fault('it sent more bytes than were asked for')
  if (size !== null && asked.offset + bytes.length > size) throw fault('it sent bytes past the size it gave')
  if (size !== null && end && asked.offset + bytes.length < size) throw fault('it said the answer ended before the size it gave')
  return { status, headers: rawHeadersOf(headers), size, bytes, end, listing: listing === true, entry: asked.form === undefined || !isSet(entry) ? undefined : entryOf(entry), newer: newer === true }
}

/** What the server needs of an answer's first read, with the headers filtered: `headers` holds only what it may pass on, in lower case. */
export interface AnswerHead {
  readonly status: number
  readonly size: number | null
  readonly contentType: string | undefined
  readonly headers: Readonly<Record<string, string>>
}

/** `location` of a redirect, as a value the browser follows: a path of the same origin, an `https:` address, or an address of a scheme the browser serves, rewritten to where it is served. */
function locationOf (value: string, served: (address: string) => string | undefined): string {
  const bad = (): ResolutionError => fault('it redirected to a location that is not a path, an https address or an address the browser serves')
  if (value.startsWith('/')) {
    if (value.startsWith('//') || value.includes('\\') || !URL.canParse(value, 'https://origin.invalid') || new URL(value, 'https://origin.invalid').host !== 'origin.invalid') throw bad()
    return value
  }
  if (!ADDRESS_SCHEME.test(value)) throw bad()
  if (value.slice(0, 8).toLowerCase() === 'https://') {
    if (!URL.canParse(value)) throw bad()
    const url = new URL(value)
    if (url.username !== '' || url.password !== '') throw bad()
    return url.href
  }
  const rewritten = served(value)
  if (rewritten === undefined) throw bad()
  return rewritten
}

/**
 * The headers and status of a read's answer, as the server serves them. `served` rewrites an address of a scheme the browser serves to its
 * served URL, or says it is no such address. Anything not on the list is left out whatever its name; a value on the list that breaks its rule is a fault.
 */
export function headOf (answer: ReadAnswer, served: (address: string) => string | undefined): AnswerHead {
  const { status } = answer
  const single = new Map<string, string>()
  const policies: string[] = []
  for (const { name, value } of answer.headers) {
    if (name === 'content-security-policy') {
      policies.push(value)
      continue
    }
    if (!SINGLE.has(name)) continue
    if (single.has(name)) throw fault(`it said ${name} twice`)
    single.set(name, value)
  }
  const headers: Record<string, string> = {}
  const type = single.get('content-type')
  if (type !== undefined && !MEDIA_TYPE.test(type)) throw fault('it gave a content-type that is not a media type')
  const encoding = single.get('content-encoding')?.toLowerCase()
  if (encoding !== undefined && encoding !== 'identity') {
    if (!ENCODINGS.has(encoding)) throw fault('it gave a content-encoding the browser does not pass on')
    headers['content-encoding'] = encoding
  }
  for (const name of PASSED) {
    const value = single.get(name)
    if (value !== undefined) headers[name] = value
  }
  const frames = single.get('x-frame-options')?.toUpperCase()
  if (frames !== undefined) {
    if (frames !== 'DENY' && frames !== 'SAMEORIGIN') throw fault('it gave an x-frame-options that is neither DENY nor SAMEORIGIN')
    headers['x-frame-options'] = frames
  }
  if (single.get('access-control-allow-origin') === '*') headers['access-control-allow-origin'] = '*'
  if (policies.length > 0) headers['content-security-policy'] = policies.join(', ')
  const redirected = status >= 300 && status < 400
  const where = single.get('location')
  if (redirected) {
    if (where === undefined) throw fault('it redirected with no location')
    headers['location'] = locationOf(where, served)
  }
  if (status === 204 && (answer.size ?? 0) > 0) throw fault('it answered 204 with a body')
  if (status === 204 && answer.bytes.length > 0) throw fault('it answered 204 with a body')
  return { status, size: answer.size, contentType: type, headers }
}

/** The reads of one answer say one thing about the bytes: a later read that changes the status, the size, the type or the encoding is a fault. */
export function sameHead (first: AnswerHead, next: AnswerHead): void {
  if (first.status !== next.status) throw fault('the status changed while the answer was read')
  if (first.size !== next.size) throw fault('the size changed while the answer was read')
  if (first.contentType !== next.contentType) throw fault('the content-type changed while the answer was read')
  if (first.headers['content-encoding'] !== next.headers['content-encoding']) throw fault('the content-encoding changed while the answer was read')
}

// The value checks an integration declaration, a standard code list and a widget share: one
// id, a display name, a path inside the bundle, a hash, an address, a code. Same stance as
// manifest.ts: the input is adversarial and every check rejects rather than repairs.

import { INTEGRATION_LIMITS } from '../../contracts/index.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { CID_PATTERN } from '../../broker/policy/pin.js'
import { parseStandardCode } from '../../broker/policy/standard-code.js'
import { RESERVED_TOP_LEVEL_DOMAINS } from '../../protocols/reserved-names.js'
import { ManifestInvalid, UNSAFE_TEXT_CHARS, describeValue, isAny, optionalStringArray, reject, validateRelativePath } from './manifest.js'
import { httpsUrlRejection } from './support.js'

const ID_PATTERN = /^[a-z][a-z0-9-]*$/
const SHA256_HEX = /^[0-9a-f]{64}$/
const NAME_LABEL = /^[a-z0-9-]{1,63}$/
const TOP_LEVEL_LABEL = /^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const CIDV0 = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/
const MAX_NAME = 253
const MAX_PATH_LENGTH = 1024
const MAX_TEXT = 200

/** AI-chosen: the longest list of codes, record types, namespaces or schemes one declaration carries. Provisional until a real declaration needs more. */
export const MAX_LIST = 32

export type Fields = Record<string, unknown>

class EntrySkipped extends Error {}

/** Unwinds to the entry's reader, which skips the entry and lists the reason: the member is one this build does not have, and declaring grants nothing. */
export function skip (reason: string): never {
  throw new EntrySkipped(reason)
}

/** The reason an entry is skipped, when `error` is a `skip`; any other error is rethrown. */
export function skipReason (error: unknown): string {
  if (error instanceof EntrySkipped) return error.message
  throw error
}

/** The reason a `reject` gave, for a reader that drops what it refuses; any other error is rethrown. */
export function rejectionReason (error: unknown): string {
  if (error instanceof ManifestInvalid) return error.message
  throw error
}

/**
 * `read`, except in a pinned manifest: a field this build refuses is then left out and listed, because the
 * earlier build that pinned it ignored the field, and refusing it now would lose the manifest.
 */
export function readOrIgnore<T extends { readonly ignored: readonly string[] }, N extends object> (pinned: boolean, field: string, read: () => T, none: N): T | (N & { readonly ignored: readonly string[] }) {
  if (!pinned) return read()
  try {
    return read()
  } catch (error) {
    return { ...none, ignored: [`${field}: ${rejectionReason(error)}: ignored`] }
  }
}

/**
 * The top-level domain of `value` when it is made as a name is: lower-case labels of letters, digits and hyphens, one to 63 characters each, at
 * most 253 in all, under a top-level domain that starts with a letter (so no IP literal is a name). Whether that domain is one the browser keeps
 * for itself (`RESERVED_TOP_LEVEL_DOMAINS`) is for the caller, and which resolver answers the name is decided when it is read, as for any name.
 */
function nameTopLevel (value: string): string | undefined {
  if (value.length > MAX_NAME) return undefined
  const labels = value.split('.')
  const top = labels.pop()
  return top !== undefined && labels.length > 0 && labels.every((label) => NAME_LABEL.test(label)) && TOP_LEVEL_LABEL.test(top) ? top : undefined
}

function ipfsAddress (value: string): boolean {
  if (!value.startsWith('ipfs://')) return false
  const cid = value.slice('ipfs://'.length)
  return CID_PATTERN.test(cid) || CIDV0.test(cid)
}

/** `object` without the members whose value is `undefined`, so an omitted optional member stays omitted. */
export function compact (object: Fields): Fields {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined))
}

export function present (raw: Fields, key: string): unknown {
  return ownProperty(raw, key, isAny)
}

/** A string of 1 to `max` characters with nothing a person cannot see (a line break only when `lineBreaks`), or undefined when absent. */
export function optionalText (raw: Fields, path: string, key: string, max = MAX_TEXT, lineBreaks = false): string | undefined {
  const value = present(raw, key)
  if (value === undefined) return undefined
  if (typeof value !== 'string') reject(`${path}.${key} must be a string, got ${describeValue(value)}`)
  if (value.length === 0 || value.length > max) reject(`${path}.${key} must be 1-${String(max)} characters, got ${String(value.length)}`)
  if (UNSAFE_TEXT_CHARS.test(lineBreaks ? value.replaceAll('\n', '') : value)) reject(`${path}.${key} contains an unsafe character (a control code, bidi override or zero-width character)`)
  if (value.trim().length === 0) reject(`${path}.${key} must contain a non-whitespace character`)
  return value
}

export function requiredText (raw: Fields, path: string, key: string, max = MAX_TEXT): string {
  const value = optionalText(raw, path, key, max)
  if (value === undefined) reject(`${path}.${key} is required`)
  return value
}

/** Lower-case letters, digits and hyphens, starting with a letter: the shape of an integration's and a widget's `id`. */
export function checkId (id: string, at: string): void {
  if (id.length > INTEGRATION_LIMITS.idLength || !ID_PATTERN.test(id)) {
    reject(`${at} must be lower-case letters, digits and hyphens, starting with a letter, at most ${String(INTEGRATION_LIMITS.idLength)} characters: ${describeValue(id)}`)
  }
}

export function checkStandardCode (code: string, at: string): void {
  if (parseStandardCode(code) === null) reject(`${at} is not a standard code (NAME_MAJOR_MINOR[_PROFILE][@definer]): ${describeValue(code)}`)
}

export function standardCode (raw: Fields, path: string, key: string, required: boolean): string | undefined {
  const value = present(raw, key)
  if (value === undefined) return required ? reject(`${path}.${key} is required`) : undefined
  if (typeof value !== 'string') reject(`${path}.${key} must be a string, got ${describeValue(value)}`)
  checkStandardCode(value, `${path}.${key}`)
  return value
}

/** A path in the site's bundle, written relative to its root and staying inside it. */
export function bundlePath (raw: Fields, path: string, key: string, required = false): string | undefined {
  const value = present(raw, key)
  if (value === undefined) return required ? reject(`${path}.${key} is required`) : undefined
  if (typeof value !== 'string') reject(`${path}.${key} must be a string, got ${describeValue(value)}`)
  if (value.length === 0 || value.length > MAX_PATH_LENGTH) reject(`${path}.${key} must be 1-${String(MAX_PATH_LENGTH)} characters, got ${String(value.length)}`)
  validateRelativePath(`${path}.${key}`, value)
  return value
}

export function sha256 (raw: Fields, path: string, key: string, required = false): string | undefined {
  const value = present(raw, key)
  if (value === undefined) return required ? reject(`${path}.${key} is required`) : undefined
  if (typeof value !== 'string' || !SHA256_HEX.test(value)) reject(`${path}.${key} must be 64 lower-case hexadecimal digits, got ${describeValue(value)}`)
  return value
}

export function httpsUrl (raw: Fields, path: string, key: string, required = false): string | undefined {
  const value = present(raw, key)
  if (value === undefined) return required ? reject(`${path}.${key} is required`) : undefined
  if (typeof value !== 'string') reject(`${path}.${key} must be a string, got ${describeValue(value)}`)
  const problem = httpsUrlRejection(value)
  if (problem !== null) reject(`${path}.${key} ${problem}: ${describeValue(value)}`)
  return value
}

/** Where published results live: an `ipfs://` address, a name or an https URL. */
export function address (raw: Fields, path: string, key: string): string {
  const value = present(raw, key)
  if (value === undefined) reject(`${path}.${key} is required`)
  if (typeof value !== 'string') reject(`${path}.${key} must be a string, got ${describeValue(value)}`)
  const top = nameTopLevel(value)
  if (top !== undefined && RESERVED_TOP_LEVEL_DOMAINS.has(top)) reject(`${path}.${key} must not be a name under .${top}, a top-level domain kept for special use, got ${describeValue(value)}`)
  if (top === undefined && !ipfsAddress(value) && httpsUrlRejection(value) !== null) {
    reject(`${path}.${key} must be an ipfs:// address, a name or an https: URL, got ${describeValue(value)}`)
  }
  return value
}

/** A non-empty list of distinct strings, each held to `check`; undefined when absent and not `required`. */
export function stringList (raw: Fields, path: string, key: string, check: (item: string, at: string) => void, required = false, max = MAX_LIST): readonly string[] | undefined {
  const field = path.length > 0 ? `${path}.${key}` : key
  const list = optionalStringArray(raw, path, key, max, (item, index) => { check(item, `${field}[${String(index)}]`) })
  if (list === undefined) return required ? reject(`${field} is required`) : undefined
  const repeated = list.find((item, index) => list.indexOf(item) !== index)
  if (repeated !== undefined) reject(`${field} lists ${describeValue(repeated)} twice`)
  return list
}

/** A token of the kind a vocabulary word is: lower-case letters, digits, hyphens and dots. */
export function checkToken (item: string, at: string): void {
  if (!/^[a-z0-9][a-z0-9.-]{0,63}$/.test(item)) reject(`${at} must be lower-case letters, digits, hyphens and dots, got ${describeValue(item)}`)
}

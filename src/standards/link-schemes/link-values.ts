// The values a link-scheme file reads a part of a link with (a path, a query value or a TLV entry), and the checks that refuse a file that
// states one wrongly. A value kind is an encoding with bounds: none of them names a chain, a network or a service. The tags a value carries are
// words the file chooses, and the only thing a reader does with them is compare them (`agree`).

import { checkWhole, strictObject, type Json } from '../validate-support.js'

/** A count, as a whole number, a list of the numbers allowed, or a range. */
export type Size = number | readonly number[] | { readonly min?: number, readonly max?: number }

export interface Bech32Rule {
  /** The longest text, checksum included. */
  readonly max: number
  /** The checksum variant; `any` accepts both. */
  readonly variant: 'bech32' | 'bech32m' | 'any'
  /** The human-readable part, in lower case, to the tag it carries: a name, or `/pattern/` for a family of them. Absent: any part, no tag. */
  readonly hrp?: Readonly<Record<string, string>>
  /** The first data word is a version, and these are the versions allowed; `bytes` and `entries` read the words after it. */
  readonly version?: Size
  /** How many data words there are, version included, checksum excluded. */
  readonly words?: Size
  /** The data regrouped into bytes with no padding left over, and how many there are. */
  readonly bytes?: Size
  /** The bytes read as type-length-value entries, to the end: the rules of the types listed, every other type passing. */
  readonly entries?: Readonly<Record<string, EntryRule>>
}

export interface EntryRule {
  /** How many entries of the type there are: exactly one when absent. */
  readonly count?: Size
  readonly bytes?: Size
  /** The entry as text: printable ASCII, or UTF-8. */
  readonly text?: 'ascii' | 'utf8'
  /** What the text must be: one of these. */
  readonly values?: readonly ValueKind[]
}

export interface Base58Rule {
  /** The first byte of the payload to the tag it carries. */
  readonly versions: Readonly<Record<string, string>>
  /** The payload's bytes, version included, checksum excluded. */
  readonly bytes: Size
  /** The text's characters. */
  readonly length?: Size
}

export type ValueKind =
  | { readonly pattern: string, readonly flags?: 'i', readonly tag?: string, readonly max?: number }
  | { readonly decimal: { readonly places: number, readonly max: number }, readonly tag?: string, readonly max?: number }
  | { readonly bech32: Bech32Rule, readonly max?: number }
  | { readonly base58check: Base58Rule, readonly max?: number }
  | { readonly url: { readonly schemes: readonly string[] }, readonly max?: number }

export const TAG = /^[a-z0-9][a-z0-9-]{0,30}$/
const KINDS = ['pattern', 'decimal', 'bech32', 'base58check', 'url'] as const
const MAX_PATTERN = 256
const MAX_NUMBER = 65_536
/** A group holding a quantifier that is itself repeated, a look-around or a back reference: a pattern that can take long on a link of thousands of characters. */
const SLOW_PATTERN = /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)[+*{]|\(\?[<=!]|\\[1-9k]/

/** Whether `count` is one the size allows. */
export function sizeFits (size: Size, count: number): boolean {
  if (typeof size === 'number') return count === size
  if (Array.isArray(size)) return size.includes(count)
  const { min, max } = size as { min?: number, max?: number }
  return (min === undefined || count >= min) && (max === undefined || count <= max)
}

export function checkSize (value: unknown, path: string, errors: string[], most = MAX_NUMBER): void {
  if (Number.isSafeInteger(value)) return checkWhole(value, path, 0, most, errors)
  if (Array.isArray(value)) {
    if (value.length === 0 || value.length > 8 || value.some((item) => !Number.isSafeInteger(item) || (item as number) < 0 || (item as number) > most)) {
      errors.push(`${path}: a list of 1 to 8 whole numbers from 0 to ${most}`)
    }
    return
  }
  const range = strictObject(value, path, [], ['min', 'max'], errors)
  if (range === null) return
  if (range.min === undefined && range.max === undefined) errors.push(`${path}: a range needs a min or a max`)
  for (const key of ['min', 'max']) if (range[key] !== undefined) checkWhole(range[key], `${path}.${key}`, 0, most, errors)
  if (typeof range.min === 'number' && typeof range.max === 'number' && range.min > range.max) errors.push(`${path}: min is above max`)
}

/** A pattern the reader anchors itself: no `^` first, no `$` last, and nothing that can backtrack for long. */
export function checkPattern (source: unknown, flags: unknown, path: string, errors: string[]): void {
  if (typeof source !== 'string' || source.length === 0 || source.length > MAX_PATTERN) {
    errors.push(`${path}: a pattern of 1 to ${MAX_PATTERN} characters`)
    return
  }
  if (source.startsWith('^') || source.endsWith('$')) errors.push(`${path}: the reader anchors a pattern: no ^ first or $ last`)
  if (SLOW_PATTERN.test(source)) errors.push(`${path}: no repeated group that holds a quantifier, no look-around, no back reference`)
  try {
    void new RegExp(`^(?:${source})$`, flags === 'i' ? 'i' : '')
  } catch {
    errors.push(`${path}: not a regular expression`)
  }
}

/** A tag: the word a value carries for `agree`. */
export function checkTag (value: unknown, path: string, errors: string[]): void {
  if (typeof value !== 'string' || !TAG.test(value)) errors.push(`${path}: a tag of lower case letters, digits and hyphens, at most 31 characters`)
}

/** A map from a name, or a `/pattern/` family of names, to a tag. */
function checkNames (value: unknown, path: string, names: RegExp, errors: string[]): void {
  const map = strictObject(value, path, [], Object.keys(value as object ?? {}), errors)
  if (map === null) return
  const keys = Object.keys(map)
  if (keys.length === 0 || keys.length > 8) errors.push(`${path}: 1 to 8 entries`)
  for (const key of keys) {
    if (key.length > 2 && key.startsWith('/') && key.endsWith('/')) checkPattern(key.slice(1, -1), undefined, `${path}[${JSON.stringify(key)}]`, errors)
    else if (!names.test(key)) errors.push(`${path}: ${JSON.stringify(key)} is not a name`)
    checkTag(map[key], `${path}[${JSON.stringify(key)}]`, errors)
  }
}

/** One value kind; `counted` says it sits in a query parameter's list, the one place `max` counts anything. */
export function checkValueKind (value: unknown, path: string, errors: string[], allowed: readonly (typeof KINDS[number])[], counted: boolean): void {
  const kind = typeof value === 'object' && value !== null ? KINDS.find((name) => Object.hasOwn(value, name)) : undefined
  if (kind === undefined || !allowed.includes(kind)) {
    errors.push(`${path}: must be one value kind of ${allowed.join(', ')}`)
    return
  }
  const optional = [...(counted ? ['max'] : []), ...(kind === 'pattern' ? ['flags', 'tag'] : kind === 'decimal' ? ['tag'] : [])]
  const object = strictObject(value, path, [kind], optional, errors)
  if (object === null) return
  if (object.max !== undefined) checkWhole(object.max, `${path}.max`, 1, 64, errors)
  if (object.tag !== undefined) checkTag(object.tag, `${path}.tag`, errors)
  if (object.flags !== undefined && object.flags !== 'i') errors.push(`${path}.flags: only "i"`)
  const body = object[kind]
  if (kind === 'pattern') checkPattern(body, object.flags, `${path}.pattern`, errors)
  else if (kind === 'decimal') checkDecimal(body, `${path}.decimal`, errors)
  else if (kind === 'bech32') checkBech32(body, `${path}.bech32`, errors)
  else if (kind === 'base58check') checkBase58(body, `${path}.base58check`, errors)
  else checkUrl(body, `${path}.url`, errors)
}

function checkDecimal (value: unknown, path: string, errors: string[]): void {
  const rule = strictObject(value, path, ['places', 'max'], [], errors)
  if (rule === null) return
  checkWhole(rule.places, `${path}.places`, 1, 18, errors)
  checkWhole(rule.max, `${path}.max`, 1, 1_000_000_000_000, errors)
}

function checkUrl (value: unknown, path: string, errors: string[]): void {
  const rule = strictObject(value, path, ['schemes'], [], errors)
  if (rule === null) return
  const schemes = rule.schemes
  if (!Array.isArray(schemes) || schemes.length === 0 || schemes.length > 4 || schemes.some((scheme) => typeof scheme !== 'string' || !/^[a-z][a-z0-9+.-]{0,30}$/.test(scheme))) {
    errors.push(`${path}.schemes: 1 to 4 lower case URL schemes`)
  }
}

function checkBase58 (value: unknown, path: string, errors: string[]): void {
  const rule = strictObject(value, path, ['versions', 'bytes'], ['length'], errors)
  if (rule === null) return
  const versions = strictObject(rule.versions, `${path}.versions`, [], Object.keys((rule.versions ?? {}) as object), errors)
  if (versions !== null) {
    const keys = Object.keys(versions)
    if (keys.length === 0 || keys.length > 8) errors.push(`${path}.versions: 1 to 8 entries`)
    for (const key of keys) {
      if (!/^(0|[1-9]\d{0,2})$/.test(key) || Number(key) > 255) errors.push(`${path}.versions: ${JSON.stringify(key)} is not a byte`)
      checkTag(versions[key], `${path}.versions[${JSON.stringify(key)}]`, errors)
    }
  }
  checkSize(rule.bytes, `${path}.bytes`, errors, 64)
  if (rule.length !== undefined) checkSize(rule.length, `${path}.length`, errors, 128)
}

function checkBech32 (value: unknown, path: string, errors: string[]): void {
  const rule = strictObject(value, path, ['max', 'variant'], ['hrp', 'version', 'words', 'bytes', 'entries'], errors)
  if (rule === null) return
  checkWhole(rule.max, `${path}.max`, 8, 4096, errors)
  if (rule.variant !== 'bech32' && rule.variant !== 'bech32m' && rule.variant !== 'any') errors.push(`${path}.variant: bech32, bech32m or any`)
  if (rule.hrp !== undefined) checkNames(rule.hrp, `${path}.hrp`, /^[\x21-\x7e]{1,83}$/, errors)
  if (rule.version !== undefined) checkSize(rule.version, `${path}.version`, errors, 31)
  for (const key of ['words', 'bytes']) if (rule[key] !== undefined) checkSize(rule[key], `${path}.${key}`, errors, 4096)
  if (rule.entries !== undefined) checkEntries(rule.entries, `${path}.entries`, errors)
}

function checkEntries (value: unknown, path: string, errors: string[]): void {
  const entries = strictObject(value, path, [], Object.keys((value ?? {}) as object), errors)
  if (entries === null) return
  const types = Object.keys(entries)
  if (types.length === 0 || types.length > 8) errors.push(`${path}: 1 to 8 types`)
  for (const type of types) {
    const where = `${path}[${JSON.stringify(type)}]`
    if (!/^(0|[1-9]\d{0,2})$/.test(type) || Number(type) > 255) errors.push(`${where}: a type is a byte`)
    const entry: Json | null = strictObject(entries[type], where, [], ['count', 'bytes', 'text', 'values'], errors)
    if (entry === null) continue
    if (entry.count !== undefined) checkSize(entry.count, `${where}.count`, errors, 4096)
    if (entry.bytes !== undefined) checkSize(entry.bytes, `${where}.bytes`, errors, 4096)
    if (entry.text !== undefined && entry.text !== 'ascii' && entry.text !== 'utf8') errors.push(`${where}.text: ascii or utf8`)
    if (entry.values === undefined) continue
    if (entry.text === undefined) errors.push(`${where}.values: need the entry read as text`)
    if (!Array.isArray(entry.values) || entry.values.length === 0 || entry.values.length > 4) errors.push(`${where}.values: 1 to 4 value kinds`)
    else entry.values.forEach((kind, index) => { checkValueKind(kind, `${where}.values[${index}]`, errors, ['pattern', 'decimal', 'url'], false) })
  }
}

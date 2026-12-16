// The format of a record type (orivon-record-type/2): which identifiers a source of that record type may report for the content it
// loaded and how they are spelled, and how the records of a name that name content of this type read: its contenthash codes, text forms,
// DNSLink namespaces, content and key spellings, and the words a person reads it by. The core reads it as data: a source can only name
// content of its own kind, and no code of the core says which code, prefix or namespace means which network.

import { checkFlag, checkText, checkWhole, strictObject, type Json } from './validate-support.js'
import { checkReading } from './record-type-reading.js'
import type { ContenthashEntry, ContentSpelling, DnslinkNamespace, KeySpelling, TextForm } from './record-type-reading.js'

export type { ContenthashEntry, ContentSpelling, DnslinkNamespace, KeySpelling, TextForm } from './record-type-reading.js'

export const RECORD_TYPE_FORMAT = 'orivon-record-type/2'

export interface IdentifierForm {
  /** The identifier is `<prefix>:<value>`. */
  readonly prefix: string
  /** What the value after the colon looks like: anchored, characters and counted repeats only. */
  readonly pattern: string
  /** The record's own value is this identity, so a report must equal it. False when the source chooses (a mutable pointer) or the identity is anchored elsewhere. */
  readonly fixedByRecord: boolean
  /** A few words the person reads next to the identity, for a form that proves less ("older hash"). */
  readonly label?: string
}

/** The words a page is told of a value that names no content of the type: plain text, at most `MAX_WORDS` characters each. */
export interface AddressWords {
  /** For any value that is not content of the type. */
  readonly refusal: string
  /** Instead, for a value that is not one bare word of letters and digits (a path, a name, a space), when the type has more to say of it. */
  readonly notAWord?: string
  /** Instead, for a bare word that is a content id of the type's key codec: it names something looked up, not content. Needs `key`. */
  readonly ofKey?: string
}

export interface RecordTypeDefinition {
  readonly format: typeof RECORD_TYPE_FORMAT
  /** The record type this defines, as the name's records spell it: `ipfs`, `arw`. */
  readonly recordType: string
  /** The identifiers a source of this record type may report; none when it reports no identity. */
  readonly identifierForms: readonly IdentifierForm[]
  /** What a person calls the records of this type: the badge of a row of the load order and the noun of a question. */
  readonly name?: string
  /** The text key of a name's records a record of this type is read from. */
  readonly textKey?: string
  /** Only a reader that hashes every block itself checks a record of this type: a source's word that it checked the bytes is not the check. */
  readonly readerChecks?: true
  /**
   * A type read only from a program on this computer (`readerChecks` types only): a row of it that reads servers over the network is never read for a principal's code while no row of the type that reads a program here is On,
   * and an installed integration's server is never an endpoint source for it. Without it such a row stays as the person placed it.
   */
  readonly readsFromNodeOnly?: true
  /** What a page that asked to fetch a value by its address is told when the value names no content of this type. */
  readonly addressWords?: AddressWords
  /** How the id of content of this type is spelled. */
  readonly content?: ContentSpelling
  /** How a key whose latest value is content of this type is spelled. */
  readonly key?: KeySpelling
  /** The contenthash codes (and the one text a contenthash may be) that name this type's records. */
  readonly contenthash?: readonly ContenthashEntry[]
  /** The text forms of a name's records and defaults that name this type's records. */
  readonly text?: readonly TextForm[]
  /** The DNSLink namespaces whose values are this type's records. */
  readonly dnslink?: readonly DnslinkNamespace[]
}

export type RecordTypeValidation =
  | { readonly ok: true, readonly definition: RecordTypeDefinition }
  | { readonly ok: false, readonly errors: readonly string[] }

export type RecordTypesValidation =
  | { readonly ok: true }
  | { readonly ok: false, readonly errors: readonly string[] }

const NAME = /^[a-z][a-z0-9]{0,15}$/
const TEXT_KEY = /^[a-z][a-z0-9.]{0,31}$/
const MAX_FORMS = 8
const MAX_NAME = 24
// Anchors, literal letters and digits, and character classes, each with at most a counted repeat:
// no group, alternation or open-ended repeat. Adjacent ranged repeats over overlapping classes still
// backtrack badly, so a pattern has at most one ranged repeat, no count above MAX_COUNT, and an
// identifier longer than MAX_IDENTIFIER is refused before it is matched.
const SIMPLE_PATTERN = /^\^(?:(?:\[[^\]\\[]{1,40}\]|[A-Za-z0-9])(?:\{\d{1,4}(?:,\d{1,4})?\})?){1,16}\$$/
const RANGED_REPEAT = /\{\d{1,4},\d{1,4}\}/g
const ANY_COUNT = /\{(\d+)(?:,(\d+))?\}/g
const MAX_COUNT = 256
const MAX_IDENTIFIER = 512
const UNSAFE_LABEL = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const MAX_WORDS = 160
const OPTIONAL = ['name', 'textKey', 'readerChecks', 'readsFromNodeOnly', 'addressWords', 'content', 'key', 'contenthash', 'text', 'dnslink'] as const

/** The words no record type may take: the records of a name that are no type's (a contenthash, a DDOC bundle, a link). */
export const RESERVED_WORDS: readonly string[] = ['contenthash', 'ddoc', 'link']
/** The text keys that are not a record type's: the standard `url` key of a name, and the DDOC bundle's. */
export const RESERVED_KEYS: readonly string[] = ['url', 'content.ddoc']

/** Checks `input` (parsed JSON) as a record type; every problem found is named. */
export function validateRecordType (input: unknown): RecordTypeValidation {
  const errors: string[] = []
  const definition = strictObject(input, 'recordType', ['format', 'recordType', 'identifierForms'], OPTIONAL, errors)
  if (definition === null) return { ok: false, errors }
  if (definition.format !== RECORD_TYPE_FORMAT) errors.push(`format: must be ${JSON.stringify(RECORD_TYPE_FORMAT)}`)
  if (typeof definition.recordType !== 'string' || !NAME.test(definition.recordType)) errors.push('recordType: must be a lower case word')
  else if (RESERVED_WORDS.includes(definition.recordType)) errors.push(`recordType: ${definition.recordType} is a record that is no type's`)
  const forms = definition.identifierForms
  const beforeForms = errors.length
  if (!Array.isArray(forms) || forms.length > MAX_FORMS) {
    errors.push(`identifierForms: must be a list of at most ${MAX_FORMS} forms`)
  } else {
    const seen = new Set<string>()
    forms.forEach((entry, index) => { checkForm(entry, `identifierForms[${index}]`, seen, errors) })
  }
  if (Object.hasOwn(definition, 'name')) checkText(definition.name, 'name', MAX_NAME, errors)
  if (Object.hasOwn(definition, 'textKey')) checkTextKey(definition.textKey, errors)
  checkFlag(definition.readerChecks, 'readerChecks', errors)
  checkFlag(definition.readsFromNodeOnly, 'readsFromNodeOnly', errors)
  if (definition.readsFromNodeOnly === true && definition.readerChecks !== true) errors.push('readsFromNodeOnly: only a type whose records a reader checks (readerChecks) is read from a node')
  if (Object.hasOwn(definition, 'addressWords')) checkAddressWords(definition.addressWords, Object.hasOwn(definition, 'key'), errors)
  checkReading(definition, errors, errors.length === beforeForms)
  return errors.length === 0 ? { ok: true, definition: input as RecordTypeDefinition } : { ok: false, errors }
}

function checkAddressWords (input: unknown, hasKey: boolean, errors: string[]): void {
  const words = strictObject(input, 'addressWords', ['refusal'], ['notAWord', 'ofKey'], errors)
  if (words === null) return
  for (const field of ['refusal', 'notAWord', 'ofKey']) if (Object.hasOwn(words, field)) checkText(words[field], `addressWords.${field}`, MAX_WORDS, errors)
  if (Object.hasOwn(words, 'ofKey') && !hasKey) errors.push('addressWords.ofKey: only a type with a key has a key to tell of')
}

function checkTextKey (key: unknown, errors: string[]): void {
  if (typeof key !== 'string' || !TEXT_KEY.test(key)) errors.push('textKey: must be a lower case key of at most 32 characters')
  else if (RESERVED_KEYS.includes(key)) errors.push(`textKey: ${key} is read for something that is no record type`)
}

function checkForm (entry: unknown, path: string, seen: Set<string>, errors: string[]): void {
  const form = strictObject(entry, path, ['prefix', 'pattern', 'fixedByRecord'], ['label'], errors)
  if (form === null) return
  const { prefix, pattern, label } = form as Json
  if (Object.hasOwn(form, 'prefix')) {
    if (typeof prefix !== 'string' || !NAME.test(prefix)) errors.push(`${path}.prefix: must be a lower case word`)
    else if (seen.has(prefix)) errors.push(`${path}.prefix: ${prefix} is already a form of this record type`)
    else seen.add(prefix)
  }
  if (Object.hasOwn(form, 'pattern')) {
    if (typeof pattern !== 'string' || !SIMPLE_PATTERN.test(pattern)) errors.push(`${path}.pattern: must be an anchored run of characters and character classes with counted repeats`)
    else if (!boundedRepeats(pattern)) errors.push(`${path}.pattern: at most one ranged repeat, and no count above ${MAX_COUNT}`)
    else if (!compiles(pattern)) errors.push(`${path}.pattern: not a pattern`)
  }
  if (Object.hasOwn(form, 'fixedByRecord') && typeof form.fixedByRecord !== 'boolean') errors.push(`${path}.fixedByRecord: must be true or false`)
  if (label !== undefined && (typeof label !== 'string' || label.length === 0 || label.length > 40 || UNSAFE_LABEL.test(label))) {
    errors.push(`${path}.label: must be 1 to 40 characters of plain text`)
  }
}

function boundedRepeats (pattern: string): boolean {
  if ((pattern.match(RANGED_REPEAT) ?? []).length > 1) return false
  for (const match of pattern.matchAll(ANY_COUNT)) {
    if (Number(match[1]) > MAX_COUNT || Number(match[2] ?? 0) > MAX_COUNT) return false
  }
  return true
}

function compiles (pattern: string): boolean {
  try {
    return new RegExp(pattern, 'u') instanceof RegExp
  } catch {
    return false
  }
}

/** A contenthash code as the varint bytes a contenthash starts with. */
function varintBytes (code: number): number[] {
  const bytes: number[] = []
  let rest = code
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80)
    rest = Math.floor(rest / 0x80)
  }
  bytes.push(rest)
  return bytes
}

/** Whether the shorter of two byte runs starts the longer: a contenthash that begins with the one begins with the other as well, or is cut short of it. */
function startsOneAnother (a: readonly number[], b: readonly number[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.every((byte, index) => long[index] === byte)
}

/**
 * What two types of `list` share that would let one's record read as the other's: a code, a text prefix, a DNSLink namespace, a protocol word, a record type, a text key or a name; and a
 * contenthash code whose bytes begin with the text prefix of a contenthash form, or are begun by it, since a contenthash is read as that text before any code (`readContenthash`).
 */
export function validateRecordTypes (list: readonly RecordTypeDefinition[]): RecordTypesValidation {
  const errors: string[] = []
  const claimed = new Map<string, string>()
  const claim = (kind: string, value: string | number, owner: string): void => {
    const key = `${kind}\u0000${String(value)}`
    const held = claimed.get(key)
    if (held !== undefined) errors.push(`${kind} ${JSON.stringify(value)} is named by ${held} and by ${owner}`)
    else claimed.set(key, owner)
  }
  const overlapping: Array<{ readonly kind: string, readonly value: string, readonly owner: string }> = []
  const codes: Array<{ readonly code: number, readonly bytes: readonly number[], readonly owner: string }> = []
  const texts: Array<{ readonly prefix: string, readonly bytes: readonly number[], readonly owner: string }> = []
  for (const type of list) {
    const owner = type.recordType
    claim('record type', owner, owner)
    if (type.textKey !== undefined) claim('text key', type.textKey, owner)
    if (type.name !== undefined) claim('name', type.name.toLowerCase(), owner)
    for (const entry of type.contenthash ?? []) {
      if ('code' in entry) {
        claim('contenthash code', entry.code, owner)
        codes.push({ code: entry.code, bytes: varintBytes(entry.code), owner })
      } else {
        const prefix = type.text?.find((form) => form.protocol === entry.textForm)?.prefixes[0]
        if (prefix !== undefined) {
          overlapping.push({ kind: 'contenthash text', value: prefix, owner })
          texts.push({ prefix, bytes: [...new TextEncoder().encode(prefix)], owner })
        }
      }
    }
    for (const form of type.text ?? []) {
      claim('protocol word', form.protocol, owner)
      for (const prefix of form.prefixes) claim('text prefix', prefix, owner)
    }
    for (const entry of type.dnslink ?? []) overlapping.push({ kind: 'DNSLink namespace', value: entry.namespace, owner })
  }
  overlapping.forEach((one, index) => {
    for (const other of overlapping.slice(index + 1)) {
      if (one.kind === other.kind && (one.value.startsWith(other.value) || other.value.startsWith(one.value))) {
        errors.push(`${one.kind} ${JSON.stringify(one.value)} of ${one.owner} and ${JSON.stringify(other.value)} of ${other.owner} read the same values`)
      }
    }
  })
  for (const code of codes) {
    for (const text of texts) {
      if (startsOneAnother(code.bytes, text.bytes)) errors.push(`contenthash code ${code.code} of ${code.owner} and contenthash text ${JSON.stringify(text.prefix)} of ${text.owner} read the same values`)
    }
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors }
}

export const UNREAD_CODES_FORMAT = 'orivon-unread-codes/1'

export interface UnreadCode {
  readonly code: number
  /** What a record of this code is called when it is said not to be read. */
  readonly name: string
}

export type UnreadCodesValidation =
  | { readonly ok: true, readonly codes: readonly UnreadCode[] }
  | { readonly ok: false, readonly errors: readonly string[] }

/** Checks the names of the contenthash codes no record type reads, which only word an unsupported record; a code a record type reads is refused here. */
export function validateUnreadCodes (input: unknown, read: ReadonlySet<number>): UnreadCodesValidation {
  const errors: string[] = []
  const object = strictObject(input, 'unreadCodes', ['format', 'codes'], [], errors)
  if (object === null) return { ok: false, errors }
  if (object.format !== UNREAD_CODES_FORMAT) errors.push(`format: must be ${JSON.stringify(UNREAD_CODES_FORMAT)}`)
  const codes = object.codes
  if (!Array.isArray(codes) || codes.length > 16) return { ok: false, errors: [...errors, 'codes: must be a list of at most 16 codes'] }
  const seen = new Set<unknown>()
  codes.forEach((entry, index) => {
    const path = `codes[${index}]`
    const one = strictObject(entry, path, ['code', 'name'], [], errors)
    if (one === null) return
    checkWhole(one.code, `${path}.code`, 0, 2 ** 32 - 1, errors)
    checkText(one.name, `${path}.name`, MAX_NAME, errors)
    if (seen.has(one.code)) errors.push(`${path}.code: ${String(one.code)} is named twice`)
    if (typeof one.code === 'number' && read.has(one.code)) errors.push(`${path}.code: ${one.code} is read by a record type`)
    seen.add(one.code)
  })
  return errors.length === 0 ? { ok: true, codes: codes as readonly UnreadCode[] } : { ok: false, errors }
}

/** The form of `definition` that `identifier` (`<prefix>:<value>`) has, or null when it has none of them. */
export function matchIdentifier (definition: RecordTypeDefinition, identifier: string): IdentifierForm | null {
  if (identifier.length > MAX_IDENTIFIER) return null
  const colon = identifier.indexOf(':')
  if (colon < 1) return null
  const prefix = identifier.slice(0, colon)
  const form = definition.identifierForms.find((candidate) => candidate.prefix === prefix)
  return form !== undefined && new RegExp(form.pattern, 'u').test(identifier.slice(colon + 1)) ? form : null
}

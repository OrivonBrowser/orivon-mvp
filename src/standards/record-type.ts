// The format of a record type (orivon-record-type/1): which identifiers a
// source of that record type may report for the content it loaded, and how
// they are spelled. The core reads it as data and checks a source's report
// against it, so a source can only name content of its own kind.

import { strictObject, type Json } from './validate-support.js'

export const RECORD_TYPE_FORMAT = 'orivon-record-type/1'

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

export interface RecordTypeDefinition {
  readonly format: typeof RECORD_TYPE_FORMAT
  /** The record type this defines, as the name's records spell it: `ipfs`, `arw`. */
  readonly recordType: string
  /** The identifiers a source of this record type may report; none when it reports no identity. */
  readonly identifierForms: readonly IdentifierForm[]
}

export type RecordTypeValidation =
  | { readonly ok: true, readonly definition: RecordTypeDefinition }
  | { readonly ok: false, readonly errors: readonly string[] }

const NAME = /^[a-z][a-z0-9]{0,15}$/
const MAX_FORMS = 8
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

/** Checks `input` (parsed JSON) as a record type; every problem found is named. */
export function validateRecordType (input: unknown): RecordTypeValidation {
  const errors: string[] = []
  const definition = strictObject(input, 'recordType', ['format', 'recordType', 'identifierForms'], [], errors)
  if (definition === null) return { ok: false, errors }
  if (definition.format !== RECORD_TYPE_FORMAT) errors.push(`format: must be ${JSON.stringify(RECORD_TYPE_FORMAT)}`)
  if (typeof definition.recordType !== 'string' || !NAME.test(definition.recordType)) errors.push('recordType: must be a lower case word')
  const forms = definition.identifierForms
  if (!Array.isArray(forms) || forms.length > MAX_FORMS) {
    errors.push(`identifierForms: must be a list of at most ${MAX_FORMS} forms`)
  } else {
    const seen = new Set<string>()
    forms.forEach((entry, index) => { checkForm(entry, `identifierForms[${index}]`, seen, errors) })
  }
  return errors.length === 0 ? { ok: true, definition: input as RecordTypeDefinition } : { ok: false, errors }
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

/** The form of `definition` that `identifier` (`<prefix>:<value>`) has, or null when it has none of them. */
export function matchIdentifier (definition: RecordTypeDefinition, identifier: string): IdentifierForm | null {
  if (identifier.length > MAX_IDENTIFIER) return null
  const colon = identifier.indexOf(':')
  if (colon < 1) return null
  const prefix = identifier.slice(0, colon)
  const form = definition.identifierForms.find((candidate) => candidate.prefix === prefix)
  return form !== undefined && new RegExp(form.pattern, 'u').test(identifier.slice(colon + 1)) ? form : null
}

// The format of a scheme file (orivon-scheme/1): the offline vectors of the calls a protocol row answers (`PROTOCOL_0_1`) for one
// URL scheme. Orivon keeps one file per scheme it defines, as it keeps one file per record type. A row for a scheme with a file is
// held to the file's vectors when it is installed, so what it says about an address is what the standard for that scheme says.

import { VECTOR_ERROR_CODES, type VectorErrorCode } from '../module-format.js'
import { checkList, checkFlag, strictObject, type Json } from '../validate-support.js'

export const SCHEME_FORMAT = 'orivon-scheme/1'

/** The functions of `PROTOCOL_0_1`, and the fields each answers. */
export const SCHEME_FUNCTIONS = ['canonical', 'mount', 'read'] as const
export type SchemeFunction = typeof SCHEME_FUNCTIONS[number]

export const RESULT_FIELDS: Readonly<Record<SchemeFunction, readonly string[]>> = Object.freeze({
  canonical: ['name', 'refusal'],
  mount: ['mountId', 'identity', 'problem', 'detail'],
  read: ['status', 'headers', 'size', 'bytes', 'end']
})

/** A vector's calls, in the order the function takes its arguments. */
const ARGUMENTS: Readonly<Record<SchemeFunction, readonly ArgumentRule[]>> = Object.freeze({
  canonical: [{ kind: 'scheme' }, { kind: 'text', max: 253 }],
  mount: [{ kind: 'scheme' }, { kind: 'text', max: 253 }, { kind: 'text', max: 64 }],
  read: [{ kind: 'text', max: 64 }, { kind: 'text', max: 1024 }, { kind: 'text', max: 2048 }, { kind: 'whole', max: 512 * 1_048_576 }, { kind: 'whole', max: 1_048_576 }]
})

type ArgumentRule = { readonly kind: 'scheme' } | { readonly kind: 'text', readonly max: number } | { readonly kind: 'whole', readonly max: number }

export type SchemeExpectation =
  /** The answer is this value exactly (bytes written as lower-case hexadecimal). */
  | { readonly kind: 'equals', readonly value: unknown }
  /** The listed fields of the answer are these values; the `text` fields are some words, whatever they say. */
  | { readonly kind: 'fields', readonly fields: Readonly<Record<string, unknown>>, readonly text?: readonly string[] }
  | { readonly kind: 'error', readonly code: VectorErrorCode }

export interface SchemeVector {
  readonly fn: SchemeFunction
  readonly args: readonly unknown[]
  readonly expect: SchemeExpectation
  /** Needs the network; run only when a conformance run asks for live vectors. */
  readonly live?: true
}

export interface SchemeFile {
  readonly format: typeof SCHEME_FORMAT
  /** The scheme, in lower case, as a URL begins: `web3`. */
  readonly scheme: string
  readonly vectors: readonly SchemeVector[]
}

export type SchemeValidation =
  | { readonly ok: true, readonly file: SchemeFile }
  | { readonly ok: false, readonly errors: readonly string[] }

const SCHEME = /^[a-z][a-z0-9+.-]{0,30}$/
const FIELD = /^[a-z][A-Za-z0-9]{0,31}$/
const MAX_VECTORS = 64
const MAX_FIELDS = 16
const MAX_VALUE_DEPTH = 6
const MAX_VALUE_NODES = 256
const MAX_VALUE_TEXT = 2048

/** Checks `input` (parsed JSON) as a scheme file; every problem found is named. */
export function validateScheme (input: unknown): SchemeValidation {
  const errors: string[] = []
  const file = strictObject(input, 'scheme', ['format', 'scheme', 'vectors'], [], errors)
  if (file === null) return { ok: false, errors }
  if (file.format !== SCHEME_FORMAT) errors.push(`format: must be ${JSON.stringify(SCHEME_FORMAT)}`)
  if (typeof file.scheme !== 'string' || !SCHEME.test(file.scheme)) errors.push('scheme: must be a lower case URL scheme of at most 31 characters')
  const vectors = checkList(file.vectors, 'vectors', MAX_VECTORS, errors)
  if (vectors !== null) {
    const scheme = typeof file.scheme === 'string' ? file.scheme : ''
    vectors.forEach((entry, index) => { checkVector(entry, `vectors[${index}]`, scheme, errors) })
    if (!vectors.some(isOfflineAnswer)) errors.push('vectors: at least one must run offline and expect an answer, so the file can show an implementation does something')
  }
  return errors.length === 0 ? { ok: true, file: input as SchemeFile } : { ok: false, errors }
}

function isOfflineAnswer (entry: unknown): boolean {
  const vector = entry as Json | null
  const expect = vector?.expect as Json | undefined
  return vector?.live === undefined && (expect?.kind === 'equals' || expect?.kind === 'fields')
}

function checkVector (entry: unknown, path: string, scheme: string, errors: string[]): void {
  const vector = strictObject(entry, path, ['fn', 'args', 'expect'], ['live'], errors)
  if (vector === null) return
  checkFlag(vector.live, `${path}.live`, errors)
  const fn = SCHEME_FUNCTIONS.find((name) => name === vector.fn)
  if (fn === undefined) errors.push(`${path}.fn: must be one of ${SCHEME_FUNCTIONS.join(', ')}`)
  else checkArguments(fn, vector.args, `${path}.args`, scheme, errors)
  checkExpectation(vector.expect, `${path}.expect`, fn, errors)
}

function checkArguments (fn: SchemeFunction, args: unknown, path: string, scheme: string, errors: string[]): void {
  const rules = ARGUMENTS[fn]
  if (!Array.isArray(args) || args.length !== rules.length) {
    errors.push(`${path}: ${fn} takes ${rules.length} arguments`)
    return
  }
  rules.forEach((rule, index) => {
    const value: unknown = args[index]
    const where = `${path}[${index}]`
    if (rule.kind === 'scheme') {
      if (value !== scheme) errors.push(`${where}: must be the scheme of the file, ${JSON.stringify(scheme)}`)
    } else if (rule.kind === 'text') {
      if (typeof value !== 'string' || value.length > rule.max) errors.push(`${where}: must be text of at most ${rule.max} characters`)
    } else if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > rule.max) {
      errors.push(`${where}: must be a whole number from 0 to ${rule.max}`)
    }
  })
}

function checkExpectation (entry: unknown, path: string, fn: SchemeFunction | undefined, errors: string[]): void {
  const kind = typeof entry === 'object' && entry !== null ? (entry as Json).kind : undefined
  if (kind === 'equals') {
    const expect = strictObject(entry, path, ['kind', 'value'], [], errors)
    if (expect === null) return
    checkValue(expect.value, `${path}.value`, errors)
    const { value } = expect
    if (fn !== undefined && typeof value === 'object' && value !== null && !Array.isArray(value)) checkKeys(Object.keys(value), `${path}.value`, fn, errors)
  } else if (kind === 'fields') {
    const expect = strictObject(entry, path, ['kind', 'fields'], ['text'], errors)
    if (expect !== null) checkFields(expect, path, fn, errors)
  } else if (kind === 'error') {
    const expect = strictObject(entry, path, ['kind', 'code'], [], errors)
    if (expect !== null && !VECTOR_ERROR_CODES.some((code) => code === expect.code)) errors.push(`${path}.code: must be one of ${VECTOR_ERROR_CODES.join(', ')}`)
  } else {
    errors.push(`${path}.kind: must be equals, fields or error`)
  }
}

function checkFields (expect: Json, path: string, fn: SchemeFunction | undefined, errors: string[]): void {
  const fields = expect.fields
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields) || Object.keys(fields).length === 0 || Object.keys(fields).length > MAX_FIELDS) {
    errors.push(`${path}.fields: must be an object of 1 to ${MAX_FIELDS} fields`)
  } else {
    checkValue(fields, `${path}.fields`, errors)
    if (fn !== undefined) checkKeys(Object.keys(fields), `${path}.fields`, fn, errors)
  }
  if (expect.text === undefined) return
  const text = Array.isArray(expect.text) && expect.text.length > 0 && expect.text.length <= MAX_FIELDS ? expect.text as unknown[] : null
  if (text === null) {
    errors.push(`${path}.text: must be a list of 1 to ${MAX_FIELDS} field names`)
    return
  }
  const stated = typeof fields === 'object' && fields !== null ? Object.keys(fields) : []
  text.forEach((name, index) => {
    if (typeof name !== 'string' || !FIELD.test(name)) errors.push(`${path}.text[${index}]: must be a field name`)
    else if (stated.includes(name)) errors.push(`${path}.text[${index}]: ${name} is a stated field already`)
    else if (text.indexOf(name) !== index) errors.push(`${path}.text[${index}]: ${name} is listed twice`)
    else if (fn !== undefined && !RESULT_FIELDS[fn].includes(name)) errors.push(`${path}.text[${index}]: ${fn} answers no field ${name}`)
  })
}

function checkKeys (keys: readonly string[], path: string, fn: SchemeFunction, errors: string[]): void {
  for (const key of keys) if (!RESULT_FIELDS[fn].includes(key)) errors.push(`${path}: ${fn} answers no field ${key}`)
}

/** A value a vector states: plain JSON, bounded in depth, size and text, with no key that could reach a prototype. */
function checkValue (value: unknown, path: string, errors: string[]): void {
  let nodes = 0
  let bounded = true
  const visit = (item: unknown, at: string, depth: number): void => {
    nodes += 1
    if (nodes > MAX_VALUE_NODES || depth > MAX_VALUE_DEPTH) {
      if (bounded) errors.push(`${path}: a value of at most ${MAX_VALUE_NODES} parts nested ${MAX_VALUE_DEPTH} deep`)
      bounded = false
      return
    }
    if (item === null || typeof item === 'boolean') return
    if (typeof item === 'string') {
      if (item.length > MAX_VALUE_TEXT) errors.push(`${at}: text of at most ${MAX_VALUE_TEXT} characters`)
    } else if (typeof item === 'number') {
      if (!Number.isSafeInteger(item)) errors.push(`${at}: numbers are whole`)
    } else if (Array.isArray(item)) {
      item.forEach((entry, index) => { visit(entry, `${at}[${index}]`, depth + 1) })
    } else if (typeof item === 'object') {
      for (const [key, entry] of Object.entries(item)) {
        if (FIELD.test(key)) visit(entry, `${at}.${key}`, depth + 1)
        else errors.push(`${at}: ${JSON.stringify(key)} is not a field name`)
      }
    } else errors.push(`${at}: not JSON`)
  }
  visit(value, path, 0)
}

// The decoder and behaviour parts of a module's validation: where a
// decoder's file lives and what proves it, and which test vectors may name
// which functions.

import { hasHidden } from './decoders/hidden-characters.js'
import { MAX_VECTOR_ITEMS, VECTOR_ERROR_CODES } from './module-format.js'
import { checkFlag, checkList, checkText, strictObject, type Json } from './validate-support.js'

const SHA256 = /^[0-9a-f]{64}$/
const HEX_PAYLOAD = /^(?:[0-9a-f]{2}){1,8192}$/
const BUILTIN_ID = /^[a-z][a-z0-9-]{0,63}$/
const FILE_PATH = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,127}$/
const MAX_DECODER_VECTORS = 64
const MAX_FACT_LINES = 8
const MAX_FACT_LINE_CHARS = 200
const MAX_BEHAVIOUR_VECTORS = 200
/** The longest behaviour text: room for a module whose groups run to several paragraphs of what each function answers. */
const MAX_BEHAVIOUR_TEXT = 6000

/** Whether `value` is a bundle-relative path that stays inside the bundle. */
function isBundlePath (value: unknown): boolean {
  if (typeof value !== 'string' || !FILE_PATH.test(value)) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

/** A white-space character that is not a plain space, or a run of two: the decoder host writes each run as one plain space. */
const UNSHRUNK_SPACE = /[^\S ]|\s\s/u
/** The line breaks other than a line feed, which the decoder host splits a line at: spelling one as `\u{...}` would not match what it writes. */
const OTHER_LINE_BREAK = /[\r\u{85}\p{Zl}\p{Zp}]/u

/**
 * Facts a decoder can state: 1 to 8 lines joined by a line feed, each non-empty and at most 200 characters, written as the decoder host writes
 * them: no raw character that draws as nothing or as a blank (the host spells it as `\u{...}`) and no tab, no run of white space and no space
 * at either end (the host shrinks and trims them) and no line break but the line feed (the host starts a new line at it). A line that holds one
 * of those says first how to write it, since a vector that differs from the host's output fails the install with only "other facts than the
 * standard says". A list the host cut at 8 lines ends in `...`, which is a plain line here.
 */
function checkVectorFacts (facts: unknown, path: string, errors: string[]): void {
  if (typeof facts !== 'string') {
    errors.push(`${path}: must be text of 1 to ${MAX_FACT_LINES} lines`)
    return
  }
  const lines = facts.split('\n')
  if (lines.length > MAX_FACT_LINES) errors.push(`${path}: must be at most ${MAX_FACT_LINES} lines`)
  lines.forEach((line, index) => {
    const where = `${path}[line ${index + 1}]`
    if (line.includes('\t')) {
      errors.push(`${where}: write a tab as a space`)
      return
    }
    if (OTHER_LINE_BREAK.test(line)) {
      errors.push(`${where}: write a line break as a new line (\\n)`)
      return
    }
    if (hasHidden(line)) errors.push(`${where}: write a character that draws as nothing or as a blank as \\u{...}`)
    else checkText(line, where, MAX_FACT_LINE_CHARS, errors)
    if (line !== line.trim()) errors.push(`${where}: must not start or end with whitespace`)
    else if (UNSHRUNK_SPACE.test(line)) errors.push(`${where}: write white space as one plain space`)
  })
}

/** Validates `decoder`; `coreAnswered` says the module or one of its groups is answered by the core. */
export function checkDecoder (decoder: unknown, coreAnswered: boolean, errors: string[]): void {
  if (typeof decoder !== 'object' || decoder === null || Array.isArray(decoder)) {
    errors.push('decoder: must be an object')
    return
  }
  const kind = (decoder as Json).kind
  if (kind === 'builtin') {
    const spec = strictObject(decoder, 'decoder', ['kind', 'id'], [], errors)
    if (spec !== null && !(typeof spec.id === 'string' && BUILTIN_ID.test(spec.id))) {
      errors.push('decoder.id: must be a lowercase identifier of at most 64 characters')
    }
    return
  }
  if (kind !== 'wasm') {
    errors.push('decoder.kind: must be "builtin" or "wasm"')
    return
  }
  if (coreAnswered) errors.push('decoder: a coreAnswered module or group is answered by the core and cannot carry a wasm decoder')
  const spec = strictObject(decoder, 'decoder', ['kind', 'file', 'sha256', 'export', 'vectors'], [], errors)
  if (spec === null) return
  if (Object.hasOwn(spec, 'file') && !isBundlePath(spec.file)) errors.push('decoder.file: must be a path inside the bundle')
  if (Object.hasOwn(spec, 'sha256') && !(typeof spec.sha256 === 'string' && SHA256.test(spec.sha256))) {
    errors.push('decoder.sha256: must be 64 lowercase hexadecimal characters')
  }
  if (Object.hasOwn(spec, 'export') && !(typeof spec.export === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(spec.export))) {
    errors.push('decoder.export: must be the name of an export')
  }
  if (!Object.hasOwn(spec, 'vectors')) return
  const vectors = checkList(spec.vectors, 'decoder.vectors', MAX_DECODER_VECTORS, errors)
  vectors?.forEach((entry, index) => {
    const path = `decoder.vectors[${index}]`
    const vector = strictObject(entry, path, ['payload', 'facts'], [], errors)
    if (vector === null) return
    if (Object.hasOwn(vector, 'payload') && !(typeof vector.payload === 'string' && HEX_PAYLOAD.test(vector.payload))) {
      errors.push(`${path}.payload: must be lowercase hexadecimal bytes`)
    }
    if (Object.hasOwn(vector, 'facts')) checkVectorFacts(vector.facts, `${path}.facts`, errors)
  })
}

/** The fewest and most arguments a call to a function may carry, and whether the function streams its result. */
export interface ArgCount {
  readonly min: number
  readonly max: number
  readonly stream: boolean
}

/** Validates `behaviour` against the argument count of each function it can name. */
export function checkBehaviour (behaviour: unknown, argCounts: ReadonlyMap<string, ArgCount>, errors: string[]): void {
  const spec = strictObject(behaviour, 'behaviour', ['text', 'vectors'], [], errors)
  if (spec === null) return
  if (Object.hasOwn(spec, 'text')) checkText(spec.text, 'behaviour.text', MAX_BEHAVIOUR_TEXT, errors)
  if (!Array.isArray(spec.vectors) || spec.vectors.length > MAX_BEHAVIOUR_VECTORS) {
    errors.push(`behaviour.vectors: must be a list of at most ${MAX_BEHAVIOUR_VECTORS} entries`)
    return
  }
  spec.vectors.forEach((entry, index) => {
    const path = `behaviour.vectors[${index}]`
    const vector = strictObject(entry, path, ['fn', 'args', 'expect'], ['live'], errors)
    if (vector === null) return
    checkFlag(vector.live, `${path}.live`, errors)
    const count = typeof vector.fn === 'string' ? argCounts.get(vector.fn) : undefined
    checkExpectation(vector.expect, `${path}.expect`, count?.stream === true, errors)
    if (count === undefined) {
      errors.push(`${path}.fn: ${JSON.stringify(vector.fn)} is not a function of this module`)
    } else if (!Array.isArray(vector.args) || vector.args.length < count.min || vector.args.length > count.max) {
      const takes = count.min === count.max ? `${count.max}` : `${count.min} to ${count.max}`
      errors.push(`${path}.args: ${vector.fn as string} takes ${takes} arguments`)
    }
  })
}

/** `streams` says the vector names a function that streams its result: it states the items and the final value, never one value to equal. */
function checkExpectation (value: unknown, path: string, streams: boolean, errors: string[]): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${path}: must be an object`)
    return
  }
  switch ((value as Json).kind) {
    case 'equals':
      strictObject(value, path, ['kind', 'value'], [], errors)
      if (streams) errors.push(`${path}.kind: a function that streams has no one value to equal; state its items and final value, or its shape`)
      return
    case 'stream': {
      const expectation = strictObject(value, path, ['kind', 'items', 'final'], [], errors)
      if (!streams) errors.push(`${path}.kind: only a function that streams its result has items and a final value`)
      if (expectation !== null && Object.hasOwn(expectation, 'items') && !(Array.isArray(expectation.items) && expectation.items.length <= MAX_VECTOR_ITEMS)) {
        errors.push(`${path}.items: must be a list of at most ${MAX_VECTOR_ITEMS} items`)
      }
      return
    }
    case 'shape':
      strictObject(value, path, ['kind'], [], errors)
      return
    case 'error': {
      const expectation = strictObject(value, path, ['kind', 'code'], [], errors)
      const code = expectation?.code
      if (expectation !== null && !(typeof code === 'string' && (VECTOR_ERROR_CODES as readonly string[]).includes(code))) {
        errors.push(`${path}.code: must be one of ${VECTOR_ERROR_CODES.join(', ')}`)
      }
      return
    }
    default:
      errors.push(`${path}.kind: must be "equals", "shape", "error" or "stream"`)
  }
}


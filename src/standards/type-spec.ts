// The bounded type language a boundary module describes arguments and results
// in. Every string, byte string and array carries a maximum, so a module can
// never describe a value the broker would have to accept without a size.

import { USE_LIMITS } from '../contracts/index.js'

/** The forms a string may be held to besides its length. */
export const STRING_FORMATS = ['quantity'] as const
export type StringFormat = typeof STRING_FORMATS[number]

/** A hexadecimal quantity, the form of a JSON-RPC amount: `0x`, then digits with no leading zero (`0x0` for zero), at most 64 of them (256 bits). */
export const QUANTITY = /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/
/** The shortest and the longest a string held to `quantity` can be: `0x0`, and `0x` with 64 digits. */
export const QUANTITY_LENGTH = { min: 3, max: 66 } as const

export type TypeSpec =
  | { readonly kind: 'boolean' }
  | { readonly kind: 'number' }
  | { readonly kind: 'integer', readonly min: number, readonly max: number }
  | { readonly kind: 'string', readonly maxLength: number, readonly format?: StringFormat }
  | { readonly kind: 'bytes', readonly maxBytes: number }
  | { readonly kind: 'enum', readonly values: readonly string[] }
  | { readonly kind: 'nullable', readonly of: TypeSpec }
  | { readonly kind: 'array', readonly items: TypeSpec, readonly maxItems: number }
  | { readonly kind: 'object', readonly fields: Readonly<Record<string, TypeSpec>>, readonly optional?: readonly string[] }

/** How deep containers may nest; a scalar is depth 0. */
export const MAX_TYPE_DEPTH = 6
/** The largest string or byte string a module may allow: what one result may carry. */
export const MAX_TYPE_BYTES = USE_LIMITS.resultBytes
export const MAX_TYPE_ITEMS = 65_536
const MAX_FIELDS = 32
const MAX_ENUM_VALUES = 64
const MAX_ENUM_VALUE_LENGTH = 64

/** Names a handle function, an argument or an object field may never take: each reaches a prototype or breaks a promise. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'then', 'catch', 'finally', 'constructor', 'prototype', 'toString', 'valueOf', 'toJSON', 'code',
  'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__proto__'
])

/** A name a function, an argument or a field may take; the reserved list is checked separately. */
export const IDENTIFIER = /^[a-z][A-Za-z0-9]{0,63}$/

/** True for a usable name: shaped like an identifier and not reserved. */
export function isUsableName (name: unknown): name is string {
  return typeof name === 'string' && IDENTIFIER.test(name) && !RESERVED_NAMES.has(name)
}

const SCALAR_KINDS = new Set(['boolean', 'number'])

/** Appends one message per problem found in `value` as a TypeSpec, nesting included. */
export function checkTypeSpec (value: unknown, path: string, errors: string[]): void {
  if (walk(value, path, errors) > MAX_TYPE_DEPTH) errors.push(`${path}: nests deeper than ${MAX_TYPE_DEPTH}`)
}

/** Checks one type and returns its depth: a scalar is 0, a container one more than its deepest child. */
function walk (value: unknown, path: string, errors: string[], level = 0): number {
  if (level > MAX_TYPE_DEPTH) return 1
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${path}: not a type`)
    return 0
  }
  const spec = value as Record<string, unknown>
  const kind = spec.kind
  if (typeof kind !== 'string') {
    errors.push(`${path}: a type needs a kind`)
    return 0
  }
  const extra = (allowed: readonly string[]): void => {
    for (const key of Object.keys(spec)) {
      if (key !== 'kind' && !allowed.includes(key)) errors.push(`${path}: unknown field ${JSON.stringify(key)}`)
    }
  }
  if (SCALAR_KINDS.has(kind)) {
    extra([])
    return 0
  }
  switch (kind) {
    case 'integer': {
      extra(['min', 'max'])
      const { min, max } = spec
      if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || (min as number) > (max as number)) {
        errors.push(`${path}: an integer needs safe integer min and max, min not above max`)
      }
      return 0
    }
    case 'string':
      extra(['maxLength', 'format'])
      checkBound(spec.maxLength, MAX_TYPE_BYTES, `${path}.maxLength`, errors)
      checkFormat(spec, path, errors)
      return 0
    case 'bytes':
      extra(['maxBytes'])
      checkBound(spec.maxBytes, MAX_TYPE_BYTES, `${path}.maxBytes`, errors)
      return 0
    case 'enum':
      extra(['values'])
      checkEnum(spec.values, path, errors)
      return 0
    case 'nullable':
      extra(['of'])
      return 1 + walk(spec.of, `${path}.of`, errors, level + 1)
    case 'array':
      extra(['items', 'maxItems'])
      checkBound(spec.maxItems, MAX_TYPE_ITEMS, `${path}.maxItems`, errors)
      return 1 + walk(spec.items, `${path}.items`, errors, level + 1)
    case 'object':
      extra(['fields', 'optional'])
      return 1 + checkObject(spec, path, errors, level)
    default:
      errors.push(`${path}: unknown type kind ${JSON.stringify(kind)}`)
      return 0
  }
}

function checkBound (value: unknown, ceiling: number, path: string, errors: string[]): void {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > ceiling) {
    errors.push(`${path}: must be a whole number from 1 to ${ceiling}`)
  }
}

function checkFormat (spec: Record<string, unknown>, path: string, errors: string[]): void {
  if (!Object.hasOwn(spec, 'format')) return
  if (!(STRING_FORMATS as readonly unknown[]).includes(spec.format)) {
    errors.push(`${path}.format: must be one of ${STRING_FORMATS.join(', ')}`)
    return
  }
  const { maxLength } = spec
  if (Number.isSafeInteger(maxLength) && ((maxLength as number) < QUANTITY_LENGTH.min || (maxLength as number) > QUANTITY_LENGTH.max)) {
    errors.push(`${path}.maxLength: a quantity is ${QUANTITY_LENGTH.min} to ${QUANTITY_LENGTH.max} characters`)
  }
}

function checkEnum (values: unknown, path: string, errors: string[]): void {
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_ENUM_VALUES) {
    errors.push(`${path}.values: needs 1 to ${MAX_ENUM_VALUES} values`)
    return
  }
  const seen = new Set<unknown>()
  for (const entry of values) {
    if (typeof entry !== 'string' || entry.length === 0 || entry.length > MAX_ENUM_VALUE_LENGTH || seen.has(entry)) {
      errors.push(`${path}.values: each value is a distinct string of 1 to ${MAX_ENUM_VALUE_LENGTH} characters`)
      return
    }
    seen.add(entry)
  }
}

function checkObject (spec: Record<string, unknown>, path: string, errors: string[], level: number): number {
  const fields = spec.fields
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) {
    errors.push(`${path}.fields: not an object of types`)
    return 0
  }
  const names = Object.keys(fields)
  if (names.length === 0 || names.length > MAX_FIELDS) errors.push(`${path}.fields: needs 1 to ${MAX_FIELDS} fields`)
  let deepest = 0
  for (const name of names) {
    if (!isUsableName(name)) errors.push(`${path}.fields: ${JSON.stringify(name)} is not a usable field name`)
    deepest = Math.max(deepest, walk((fields as Record<string, unknown>)[name], `${path}.fields.${name}`, errors, level + 1))
  }
  const optional = spec.optional
  if (optional !== undefined) {
    if (!Array.isArray(optional) || optional.some((name) => typeof name !== 'string' || !names.includes(name))) {
      errors.push(`${path}.optional: must list field names of this object`)
    }
  }
  return deepest
}

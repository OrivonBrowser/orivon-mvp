// The arguments of a call in the shape language's words, for a confirmation whose function has no decoder to explain it: one line per
// argument, the value as it will be sent and never a word the caller chose to describe it. Pure. The caller cleans the text for the screen.

import type { ArgSpec } from './module-format.js'
import type { TypeSpec } from './type-spec.js'

export interface ArgumentLine {
  readonly label: string
  readonly value: string
}

const TEXT_SHOWN = 80
const ITEMS_SHOWN = 4
const FIELDS_SHOWN = 6
const NOT_GIVEN = 'not given'

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`

function shortText (text: string): string {
  const chars = [...text]
  return JSON.stringify(chars.length <= TEXT_SHOWN ? text : `${chars.slice(0, TEXT_SHOWN - 3).join('')}...`)
}

/** `value` in words, held to `type`; a value that does not fit its type is described by what it is, since a caller that checked the shape never sends one. */
export function wordsOf (value: unknown, type: TypeSpec, depth = 0): string {
  switch (type.kind) {
    case 'boolean': return value === true ? 'yes' : value === false ? 'no' : 'not a yes or no'
    case 'number':
    case 'integer': return typeof value === 'number' ? String(value) : 'not a number'
    case 'string': return typeof value === 'string' ? shortText(value) : 'not text'
    case 'bytes': return value instanceof Uint8Array ? plural(value.byteLength, 'byte', 'bytes') : 'not bytes'
    case 'enum': return typeof value === 'string' ? value : 'not one of the choices'
    case 'nullable': return value === null || value === undefined ? 'none' : wordsOf(value, type.of, depth)
    case 'array': {
      if (!Array.isArray(value)) return 'not a list'
      const shown = depth >= 2 ? [] : value.slice(0, ITEMS_SHOWN).map((item) => wordsOf(item, type.items, depth + 1))
      return shown.length === 0 ? plural(value.length, 'item', 'items') : `${plural(value.length, 'item', 'items')}: ${shown.join(', ')}${value.length > shown.length ? ', ...' : ''}`
    }
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'not a record'
      const record = value as Record<string, unknown>
      const names = Object.keys(type.fields).filter((name) => record[name] !== undefined)
      if (depth >= 2) return `a record with ${names.join(', ')}`
      const shown = names.slice(0, FIELDS_SHOWN).map((name) => `${name} ${wordsOf(record[name], type.fields[name] as TypeSpec, depth + 1)}`)
      return `${shown.join('; ')}${names.length > shown.length ? '; ...' : ''}`
    }
  }
}

/** One line for each argument the function declares, in order; an optional one left out reads "not given". */
export function argumentLines (specs: readonly ArgSpec[], args: readonly unknown[]): readonly ArgumentLine[] {
  return specs.map((spec, index) => ({ label: spec.name, value: index < args.length && args[index] !== undefined ? wordsOf(args[index], spec.type) : NOT_GIVEN }))
}

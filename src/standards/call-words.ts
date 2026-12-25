// The arguments of a call in the shape language's words, for a confirmation whose function has no decoder to explain it: one line per
// argument, the whole value as it will be sent and never a word the caller chose to describe it. Pure. The caller cleans the text for the screen.

import type { ArgSpec } from './module-format.js'
import type { TypeSpec } from './type-spec.js'

export interface ArgumentLine {
  readonly label: string
  readonly value: string
}

const NOT_GIVEN = 'not given'
/** Bytes up to this many (a hash, a key, an address) are written out; longer ones are files, and are counted. */
const BYTES_SHOWN = 64

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`

function bytesWords (bytes: Uint8Array): string {
  const count = plural(bytes.byteLength, 'byte', 'bytes')
  return bytes.byteLength === 0 || bytes.byteLength > BYTES_SHOWN ? count : `${count}: 0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** `value` in words, held to `type`, with nothing left out: the person allows what they read. A value that does not fit its type is described by what it is, since a caller that checked the shape never sends one. */
export function wordsOf (value: unknown, type: TypeSpec): string {
  switch (type.kind) {
    case 'boolean': return value === true ? 'yes' : value === false ? 'no' : 'not a yes or no'
    case 'number':
    case 'integer': return typeof value === 'number' ? String(value) : 'not a number'
    case 'string': return typeof value === 'string' ? JSON.stringify(value) : 'not text'
    case 'bytes': return value instanceof Uint8Array ? bytesWords(value) : 'not bytes'
    case 'enum': return typeof value === 'string' ? value : 'not one of the choices'
    case 'nullable': return value === null || value === undefined ? 'none' : wordsOf(value, type.of)
    case 'array': {
      if (!Array.isArray(value)) return 'not a list'
      const count = plural(value.length, 'item', 'items')
      return value.length === 0 ? count : `${count}: ${value.map((item) => wordsOf(item, type.items)).map((words) => type.items.kind === 'object' || type.items.kind === 'array' ? `[${words}]` : words).join(', ')}`
    }
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'not a record'
      const record = value as Record<string, unknown>
      return Object.keys(type.fields).filter((name) => record[name] !== undefined).map((name) => {
        const field = type.fields[name] as TypeSpec
        const words = wordsOf(record[name], field)
        return `${name} ${field.kind === 'object' ? `[${words}]` : words}`
      }).join('; ')
    }
  }
}

/** One line for each argument the function declares, in order; an optional one left out reads "not given". */
export function argumentLines (specs: readonly ArgSpec[], args: readonly unknown[]): readonly ArgumentLine[] {
  return specs.map((spec, index) => ({ label: spec.name, value: index < args.length && args[index] !== undefined ? wordsOf(args[index], spec.type) : NOT_GIVEN }))
}

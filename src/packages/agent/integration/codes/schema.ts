// The parameters of a tool, built from the arguments of a function in a code's module, and the way back: the arguments the model named, made into the
// list the function takes. The model's text is only ever a request; `checkArgs` (call-shape.ts) is what decides whether the arguments are sent.
import type { ArgSpec, FunctionSpec } from '../../../../standards/module-format.js'
import { QUANTITY, QUANTITY_LENGTH } from '../../../../standards/type-spec.js'
import type { TypeSpec } from '../../../../standards/type-spec.js'
import { MAX_TOOL_PARAMETER_CHARS } from '../request.js'

export type JsonSchema = Readonly<Record<string, unknown>>

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

/** The characters of the base64 text of `bytes` bytes. */
const base64Length = (bytes: number): number => Math.ceil(bytes / 3) * 4

/** The schema of a value of `type`, or null for a kind this function does not know (a module read by a browser that knows more). */
export function schemaOf (type: TypeSpec): JsonSchema | null {
  switch (type.kind) {
    case 'boolean': return { type: 'boolean' }
    case 'number': return { type: 'number' }
    case 'integer': return { type: 'integer', minimum: type.min, maximum: type.max }
    case 'string':
      return type.format === 'quantity'
        ? { type: 'string', minLength: QUANTITY_LENGTH.min, maxLength: type.maxLength, pattern: QUANTITY.source, description: 'A hexadecimal number such as 0x1f: 0x, then digits with no leading zero.' }
        : { type: 'string', maxLength: type.maxLength }
    case 'bytes': return { type: 'string', contentEncoding: 'base64', maxLength: base64Length(type.maxBytes), description: `The bytes, as base64 text, at most ${String(type.maxBytes)} bytes.` }
    case 'enum': return { type: 'string', enum: [...type.values] }
    case 'nullable': {
      const of = schemaOf(type.of)
      return of === null ? null : { anyOf: [of, { type: 'null' }] }
    }
    case 'array': {
      const items = schemaOf(type.items)
      return items === null ? null : { type: 'array', items, maxItems: type.maxItems }
    }
    case 'object': {
      const properties: Record<string, JsonSchema> = {}
      for (const [name, field] of Object.entries(type.fields)) {
        const made = schemaOf(field)
        if (made === null) return null
        properties[name] = made
      }
      const required = Object.keys(type.fields).filter((name) => !(type.optional ?? []).includes(name))
      return { type: 'object', properties, ...(required.length === 0 ? {} : { required }), additionalProperties: false }
    }
    default: return null
  }
}

/** The parameters of a tool for `fn`: an object naming each argument. Null when an argument has no schema or the whole is longer than a request carries. */
export function parametersOf (fn: FunctionSpec): JsonSchema | null {
  const properties: Record<string, JsonSchema> = {}
  for (const arg of fn.args) {
    const made = schemaOf(arg.type)
    if (made === null) return null
    properties[arg.name] = made
  }
  const required = fn.args.filter((arg) => arg.optional !== true).map((arg) => arg.name)
  const parameters: JsonSchema = { type: 'object', properties, ...(required.length === 0 ? {} : { required }), additionalProperties: false }
  return JSON.stringify(parameters).length <= MAX_TOOL_PARAMETER_CHARS ? parameters : null
}

export type MadeArgs = { readonly ok: true, readonly args: unknown[] } | { readonly ok: false, readonly reason: string }

/** The bytes base64 text stands for, or null when it is not base64 as a whole. */
function bytesOf (text: string): Uint8Array | null {
  if (!BASE64.test(text)) return null
  const binary = atob(text)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

/** `value` with the bytes in it read back from base64. A value that does not fit `type` is returned as it is, for `checkArgs` to refuse. */
function readBack (type: TypeSpec, value: unknown, path: string): { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly reason: string } {
  switch (type.kind) {
    case 'bytes': {
      if (typeof value !== 'string') return { ok: true, value }
      const bytes = value.length <= base64Length(type.maxBytes) ? bytesOf(value) : null
      return bytes === null ? { ok: false, reason: `${path}: not base64 text of at most ${String(type.maxBytes)} bytes` } : { ok: true, value: bytes }
    }
    case 'nullable': return value === null ? { ok: true, value } : readBack(type.of, value, path)
    case 'array': {
      if (!Array.isArray(value)) return { ok: true, value }
      const items: unknown[] = []
      for (const [index, item] of value.entries()) {
        const made = readBack(type.items, item, `${path}[${String(index)}]`)
        if (!made.ok) return made
        items.push(made.value)
      }
      return { ok: true, value: items }
    }
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: true, value }
      const fields: Record<string, unknown> = {}
      for (const [name, field] of Object.entries(value)) {
        const spec = Object.hasOwn(type.fields, name) ? type.fields[name] : undefined
        const made = spec === undefined ? { ok: true as const, value: field } : readBack(spec, field, `${path}.${name}`)
        if (!made.ok) return made
        fields[name] = made.value
      }
      return { ok: true, value: fields }
    }
    default: return { ok: true, value }
  }
}

/** The arguments of a call of `fn`, in the order it declares them, from the object the model named them in. */
export function argsFrom (fn: FunctionSpec, given: unknown): MadeArgs {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return { ok: false, reason: 'the arguments are not an object' }
  const named = given as Record<string, unknown>
  const known = new Set(fn.args.map((arg: ArgSpec) => arg.name))
  const unknown = Object.keys(named).find((name) => !known.has(name))
  if (unknown !== undefined) return { ok: false, reason: `${unknown}: not an argument of this function` }
  const args: unknown[] = []
  for (const arg of fn.args) {
    const made = readBack(arg.type, named[arg.name], arg.name)
    if (!made.ok) return made
    args.push(made.value)
  }
  while (args.length > 0 && args[args.length - 1] === undefined) args.pop()
  return { ok: true, args }
}

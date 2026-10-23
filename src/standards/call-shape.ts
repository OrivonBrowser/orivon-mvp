// Checks that the arguments of a call and the result an integration returned
// have the shape the module declared, and counts their bytes against the
// limits of one call. A value that passes is data the type language can
// describe and nothing else: no extra field, no accessor, no prototype
// trick, no size past what the module allowed.

import { USE_LIMITS } from '../contracts/index.js'
import type { FunctionSpec } from './module-format.js'
import type { TypeSpec } from './type-spec.js'

export type ShapeCheck =
  | { readonly ok: true, readonly bytes: number }
  | { readonly ok: false, readonly reason: string }

class Refusal extends Error {}

/** Counts bytes against `budget` as a value is read; throws a Refusal past it. */
class Meter {
  used = 0
  constructor (private readonly budget: number) {}
  add (bytes: number, path: string): void {
    this.used += bytes
    if (this.used > this.budget) throw new Refusal(`${path}: past the ${this.budget} bytes one call may carry`)
  }
}

const encoder = new TextEncoder()

/** The arguments of a call to `fn`, against its declared argument types and `USE_LIMITS.callPayloadBytes`. */
export function checkArgs (fn: FunctionSpec, args: readonly unknown[]): ShapeCheck {
  if (!Array.isArray(args) || args.length !== fn.args.length) {
    return { ok: false, reason: `takes ${fn.args.length} arguments` }
  }
  const meter = new Meter(USE_LIMITS.callPayloadBytes)
  try {
    fn.args.forEach((arg, index) => check(arg.type, args[index], arg.name, meter))
    return { ok: true, bytes: meter.used }
  } catch (error) {
    return refused(error)
  }
}

/** A result returned for `fn`, against its declared type and `USE_LIMITS.resultBytes`. */
export function checkResult (fn: FunctionSpec, value: unknown): ShapeCheck {
  const meter = new Meter(USE_LIMITS.resultBytes)
  try {
    check(fn.result, value, 'result', meter)
    return { ok: true, bytes: meter.used }
  } catch (error) {
    return refused(error)
  }
}

function refused (error: unknown): ShapeCheck {
  if (error instanceof Refusal) return { ok: false, reason: error.message }
  throw error
}

function check (spec: TypeSpec, value: unknown, path: string, meter: Meter): void {
  switch (spec.kind) {
    case 'boolean':
      if (typeof value !== 'boolean') throw new Refusal(`${path}: not a boolean`)
      meter.add(1, path)
      return
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Refusal(`${path}: not a finite number`)
      meter.add(8, path)
      return
    case 'integer':
      if (!Number.isSafeInteger(value) || (value as number) < spec.min || (value as number) > spec.max) {
        throw new Refusal(`${path}: not a whole number from ${spec.min} to ${spec.max}`)
      }
      meter.add(8, path)
      return
    case 'string':
      if (typeof value !== 'string' || value.length > spec.maxLength) throw new Refusal(`${path}: not a string of at most ${spec.maxLength} characters`)
      meter.add(encoder.encode(value).byteLength, path)
      return
    case 'bytes':
      if (!(value instanceof Uint8Array) || value.byteLength > spec.maxBytes) throw new Refusal(`${path}: not bytes of at most ${spec.maxBytes}`)
      meter.add(value.byteLength, path)
      return
    case 'enum':
      if (typeof value !== 'string' || !spec.values.includes(value)) throw new Refusal(`${path}: not one of ${spec.values.join(', ')}`)
      meter.add(value.length, path)
      return
    case 'nullable':
      meter.add(1, path)
      if (value !== null) check(spec.of, value, path, meter)
      return
    case 'array':
      checkArray(spec, value, path, meter)
      return
    case 'object':
      checkObject(spec, value, path, meter)
  }
}

function checkArray (spec: Extract<TypeSpec, { kind: 'array' }>, value: unknown, path: string, meter: Meter): void {
  if (!Array.isArray(value) || value.length > spec.maxItems) throw new Refusal(`${path}: not a list of at most ${spec.maxItems} items`)
  meter.add(8, path)
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index)
    if (descriptor === undefined || !('value' in descriptor)) throw new Refusal(`${path}[${index}]: not plain data`)
    check(spec.items, descriptor.value, `${path}[${index}]`, meter)
  }
}

function checkObject (spec: Extract<TypeSpec, { kind: 'object' }>, value: unknown, path: string, meter: Meter): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Refusal(`${path}: not an object`)
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) throw new Refusal(`${path}: not a plain object`)
  if (Object.getOwnPropertySymbols(value).length > 0) throw new Refusal(`${path}: carries a symbol key`)
  meter.add(8, path)
  const optional = spec.optional ?? []
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(spec.fields, key)) throw new Refusal(`${path}.${key}: not a field of this object`)
  }
  for (const [name, fieldSpec] of Object.entries(spec.fields)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name)
    if (descriptor === undefined) {
      if (!optional.includes(name)) throw new Refusal(`${path}.${name}: missing`)
      continue
    }
    if (!('value' in descriptor) || !descriptor.enumerable) throw new Refusal(`${path}.${name}: not plain data`)
    check(fieldSpec, descriptor.value, `${path}.${name}`, meter)
  }
}

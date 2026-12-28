// Checks that the arguments of a call and the result an integration returned
// have the shape the module declared, and counts their bytes against the
// limits of one call. A value that passes is data the type language can
// describe and nothing else: no extra field, no accessor, no prototype
// trick, no size past what the module allowed.

import { USE_LIMITS } from '../contracts/index.js'
import { isStreamResult, type FunctionSpec } from './module-format.js'
import { QUANTITY, type TypeSpec } from './type-spec.js'

export type ShapeCheck =
  | { readonly ok: true, readonly bytes: number }
  | { readonly ok: false, readonly reason: string }

/** What `streamChecker` says of an item or a final value; it also says when a value is refused for its size and not for its shape, which a stream ends `'limit'` and not `'invalid'`. */
export type StreamShapeCheck =
  | { readonly ok: true, readonly bytes: number }
  | { readonly ok: false, readonly reason: string, readonly tooBig?: true }

class Refusal extends Error {
  readonly tooBig: boolean
  constructor (message: string, tooBig = false) {
    super(message)
    this.tooBig = tooBig
  }
}

/** Counts bytes against `budget` as a value is read; throws a Refusal past it. `bound` names what the budget bounds. */
class Meter {
  used = 0
  readonly #buffers = new Set<ArrayBufferLike>()
  private readonly budget: number
  private readonly bound: string
  constructor (budget: number, bound = 'one call may carry') {
    this.budget = budget
    this.bound = bound
  }

  add (bytes: number, path: string): void {
    this.used += bytes
    if (this.used > this.budget) throw new Refusal(`${path}: past the ${this.budget} bytes ${this.bound}`, true)
  }

  /** A structured clone carries the whole buffer behind a view, not the window it shows, so that is what counts, once however many views share it. */
  addView (view: ArrayBufferView, path: string): void {
    if (this.#buffers.has(view.buffer)) return
    this.#buffers.add(view.buffer)
    this.add(view.buffer.byteLength, path)
  }
}

const encoder = new TextEncoder()

/** The arguments of a call to `fn`, against its declared argument types and `USE_LIMITS.callPayloadBytes`. */
export function checkArgs (fn: FunctionSpec, args: readonly unknown[]): ShapeCheck {
  const required = fn.args.filter((arg) => arg.optional !== true).length
  if (!Array.isArray(args) || args.length < required || args.length > fn.args.length) {
    const takes = required === fn.args.length ? `${required}` : `${required} to ${fn.args.length}`
    return { ok: false, reason: `takes ${takes} arguments` }
  }
  const meter = new Meter(USE_LIMITS.callPayloadBytes)
  try {
    fn.args.forEach((arg, index) => {
      // A missing or undefined optional argument is absent and costs no bytes.
      if (arg.optional === true && (index >= args.length || args[index] === undefined)) return
      check(arg.type, args[index], arg.name, meter)
    })
    return { ok: true, bytes: meter.used }
  } catch (error) {
    return refused(error)
  }
}

/** A result returned for `fn`, against its declared type and `USE_LIMITS.resultBytes`. A function that streams has no one result: see `streamChecker`. */
export function checkResult (fn: FunctionSpec, value: unknown): ShapeCheck {
  if (isStreamResult(fn.result)) return { ok: false, reason: 'result: a stream, whose items and final value are checked one by one' }
  const meter = new Meter(USE_LIMITS.resultBytes)
  try {
    check(fn.result, value, 'result', meter)
    return { ok: true, bytes: meter.used }
  } catch (error) {
    return refused(error)
  }
}

/** Checks the items of one stream and its final value, and keeps the running total of bytes. */
export interface StreamChecker {
  /** An item against the declared `item` type and `USE_LIMITS.streamItemBytes`; the bytes of one that passes count toward `USE_LIMITS.streamTotalBytes`, and the item that takes the total past it is refused. */
  item (value: unknown): StreamShapeCheck
  /** The final value against the declared `final` type and the bytes of `USE_LIMITS.streamTotalBytes` the items left. */
  final (value: unknown): StreamShapeCheck
}

/** The checker of one stream of `fn`, or null when `fn` does not stream. Each stream makes its own, since it holds the running total. */
export function streamChecker (fn: FunctionSpec): StreamChecker | null {
  const spec = fn.result
  if (!isStreamResult(spec)) return null
  let carried = 0
  const run = (type: TypeSpec, value: unknown, path: string, budget: number, bound: string): StreamShapeCheck => {
    const meter = new Meter(budget, bound)
    try {
      check(type, value, path, meter)
      return { ok: true, bytes: meter.used }
    } catch (error) {
      return refused(error, true)
    }
  }
  const room = (path: string): StreamShapeCheck => ({ ok: false, reason: `${path}: past the ${USE_LIMITS.streamTotalBytes} bytes a stream may carry in all`, tooBig: true })
  return {
    item (value) {
      const checked = run(spec.item, value, 'item', USE_LIMITS.streamItemBytes, 'one item of a stream may carry')
      if (!checked.ok) return checked
      if (carried + checked.bytes > USE_LIMITS.streamTotalBytes) return room('item')
      carried += checked.bytes
      return checked
    },
    final (value) {
      return run(spec.final, value, 'final', USE_LIMITS.streamTotalBytes - carried, 'a stream may carry in all')
    }
  }
}

function refused (error: unknown): ShapeCheck
function refused (error: unknown, sized: true): StreamShapeCheck
function refused (error: unknown, sized = false): StreamShapeCheck {
  if (!(error instanceof Refusal)) throw error
  return sized && error.tooBig ? { ok: false, reason: error.message, tooBig: true } : { ok: false, reason: error.message }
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
      // The refusal names the form and never the value: it reaches a log and a report.
      if (spec.format === 'quantity' && !QUANTITY.test(value)) throw new Refusal(`${path}: not a hexadecimal quantity`)
      meter.add(encoder.encode(value).byteLength + 1, path)
      return
    case 'bytes':
      if (!(value instanceof Uint8Array) || value.byteLength > spec.maxBytes) throw new Refusal(`${path}: not bytes of at most ${spec.maxBytes}`)
      meter.addView(value, path)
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
  if (Object.getPrototypeOf(value) !== Array.prototype) throw new Refusal(`${path}: not a plain list`)
  if (Reflect.ownKeys(value).length !== value.length + 1) throw new Refusal(`${path}: carries a property that is not an item`)
  meter.add(8, path)
  for (let index = 0; index < value.length; index += 1) {
    meter.add(1, path)
    const descriptor = Object.getOwnPropertyDescriptor(value, index)
    if (descriptor === undefined || !('value' in descriptor)) throw new Refusal(`${path}[${index}]: not plain data`)
    check(spec.items, descriptor.value, `${path}[${index}]`, meter)
  }
}

function checkObject (spec: Extract<TypeSpec, { kind: 'object' }>, value: unknown, path: string, meter: Meter): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Refusal(`${path}: not an object`)
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) throw new Refusal(`${path}: not a plain object`)
  meter.add(8, path)
  const optional = spec.optional ?? []
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'symbol' || !Object.hasOwn(spec.fields, key)) throw new Refusal(`${path}.${String(key)}: not a field of this object`)
  }
  for (const [name, fieldSpec] of Object.entries(spec.fields)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name)
    if (descriptor === undefined) {
      if (!optional.includes(name)) throw new Refusal(`${path}.${name}: missing`)
      continue
    }
    if (!('value' in descriptor) || !descriptor.enumerable) throw new Refusal(`${path}.${name}: not plain data`)
    meter.add(name.length, path)
    check(fieldSpec, descriptor.value, `${path}.${name}`, meter)
  }
}

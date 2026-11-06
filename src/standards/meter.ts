// What a call of a metered group used, and the most it could have used, read from the data the browser has already checked against the module's
// shapes. The rules for what counts and when are the router's (src/main/standards/); this file only reads the numbers a meter names.

import type { FunctionSpec, MeterSpec } from './module-format.js'

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

const encoder = new TextEncoder()

/** The deepest a request is read. The shapes a module states are far shallower, so a value this deep was never checked against one. */
const MAX_DEPTH = 64

/** The value at `path` (field names joined by dots) inside `value`, following own fields of objects only; undefined when any step is missing. */
export function readPath (value: unknown, path: string): unknown {
  let at = value
  for (const name of path.split('.')) {
    if (typeof at !== 'object' || at === null || Array.isArray(at) || !Object.hasOwn(at, name)) return undefined
    at = (at as Record<string, unknown>)[name]
  }
  return at
}

/**
 * What the provider reports a call used: the sum of the fields the meter names that the final result holds, or undefined when it holds none
 * or one of them is not a whole number of at least zero. A report that cannot be trusted is no report, and the call then counts at its bound.
 * A stream item is read the same way, and what it holds is the total so far.
 */
export function usageReported (meter: MeterSpec, final: unknown): number | undefined {
  let total = 0
  let found = false
  for (const path of meter.used) {
    const value = readPath(final, path)
    if (value === undefined) continue
    if (!isCount(value)) return undefined
    total = Math.min(Number.MAX_SAFE_INTEGER, total + value)
    found = true
  }
  return found ? total : undefined
}

/**
 * What `value` weighs as input: its length written as JSON, in UTF-8 bytes, with each run of bytes (an image) counted as `perBlob` instead of its length.
 * A token of any model covers at least one byte of text, so no text comes to more tokens than it has bytes. The quotes, names and separators the
 * count adds stand for the framing a provider puts around each message and part. Past `MAX_DEPTH` a value weighs the most a count can hold.
 */
export function inputWeight (value: unknown, perBlob: number): number {
  const weigh = (at: unknown, depth: number): number => {
    if (at === undefined) return 0
    if (typeof at === 'string') return encoder.encode(at).byteLength + 2
    if (ArrayBuffer.isView(at)) return perBlob
    if (typeof at !== 'object' || at === null) return String(at).length
    if (depth >= MAX_DEPTH) return Number.MAX_SAFE_INTEGER
    const members = Array.isArray(at)
      ? at.map((item: unknown) => weigh(item, depth + 1))
      : Object.entries(at).map(([name, member]) => encoder.encode(name).byteLength + 3 + weigh(member, depth + 1))
    return members.reduce((sum, member) => sum + member, 2 + Math.max(0, members.length - 1))
  }
  return Math.min(Number.MAX_SAFE_INTEGER, weigh(value, 0))
}

/**
 * The most `fn` may use for this request: the field the meter names as the bound, or what the meter states when the request leaves it out or holds no
 * whole number there, and the input of the request when the meter counts one. What a provider adds to every call is the router's to add.
 */
export function callBound (meter: MeterSpec, fn: FunctionSpec, args: readonly unknown[]): number {
  const named: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  fn.args.forEach((arg, index) => { named[arg.name] = args[index] })
  const value = readPath(named, meter.bound)
  const produced = isCount(value) ? value : meter.boundDefault
  if (meter.input === undefined) return produced
  return Math.min(Number.MAX_SAFE_INTEGER, produced + inputWeight(named[meter.input.arg], meter.input.perBlob))
}

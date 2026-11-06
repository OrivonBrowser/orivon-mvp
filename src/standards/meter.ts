// What a call of a metered group used, read from the data the browser has already checked against the module's shapes. The rules for
// what counts and when are the router's (src/main/standards/); this file only reads the two numbers a meter names.

import type { FunctionSpec, MeterSpec } from './module-format.js'

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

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

/** The most `fn` may use for this request: the field the meter names as the bound, or what the meter states when the request leaves it out or holds no whole number there. */
export function callBound (meter: MeterSpec, fn: FunctionSpec, args: readonly unknown[]): number {
  const named: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  fn.args.forEach((arg, index) => { named[arg.name] = args[index] })
  const value = readPath(named, meter.bound)
  return isCount(value) ? value : meter.boundDefault
}

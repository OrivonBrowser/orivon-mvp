// The meter of a group and the `unmetered` mark of a function, checked as validate-module.ts checks the rest of a module: every problem is
// named with its path. The shape of a meter is checked where the group is read; whether the fields it names exist is checked here, against
// the types of every function the meter counts, because that is the only place both are in view.

import { METER_LIMITS, METER_UNITS } from './module-format.js'
import { isUsableName } from './type-spec.js'
import { checkList, checkWhole, strictObject, type Json } from './validate-support.js'

/** The names of a path of fields, or null when it is not one: dotted usable names, at most `METER_LIMITS.maxPathDepth` of them. */
function namesOf (value: unknown): readonly string[] | null {
  if (typeof value !== 'string') return null
  const names = value.split('.')
  return names.length <= METER_LIMITS.maxPathDepth && names.every(isUsableName) ? names : null
}

/** Checks the meter a group declares on its own, apart from the functions it counts. */
export function checkMeterShape (value: unknown, path: string, errors: string[]): void {
  if (value === undefined) return
  const meter = strictObject(value, path, ['unit', 'used', 'bound', 'boundDefault'], ['input'], errors)
  if (meter === null) return
  if (!(METER_UNITS as readonly unknown[]).includes(meter.unit)) errors.push(`${path}.unit: must be one of ${METER_UNITS.join(', ')}`)
  const used = checkList(meter.used, `${path}.used`, METER_LIMITS.maxUsedPaths, errors)
  used?.forEach((entry, index) => {
    if (namesOf(entry) === null) errors.push(`${path}.used[${index}]: must be field names joined by dots, at most ${METER_LIMITS.maxPathDepth} deep`)
  })
  if (namesOf(meter.bound) === null) errors.push(`${path}.bound: must be an argument name and then field names joined by dots, at most ${METER_LIMITS.maxPathDepth} deep`)
  checkWhole(meter.boundDefault, `${path}.boundDefault`, 1, METER_LIMITS.maxAmount, errors)
  if (meter.input === undefined) return
  const input = strictObject(meter.input, `${path}.input`, ['arg', 'perBlob'], [], errors)
  if (input === null) return
  if (!isUsableName(input.arg)) errors.push(`${path}.input.arg: must be the name of an argument`)
  checkWhole(input.perBlob, `${path}.input.perBlob`, 1, METER_LIMITS.maxAmount, errors)
}

/** The type at the end of `names` below `type`, going through object fields only; null when the way is not there. */
function typeAt (type: unknown, names: readonly string[]): Json | null {
  let at = type as Json | undefined
  for (const name of names) {
    if (typeof at !== 'object' || at === null || at.kind !== 'object') return null
    const fields = at.fields as Json | undefined
    if (typeof fields !== 'object' || fields === null || !Object.hasOwn(fields, name)) return null
    at = fields[name] as Json
  }
  return typeof at === 'object' && at !== null ? at : null
}

/** A whole number that cannot be below zero, which is what a count of tokens is. */
const isCountType = (type: Json | null): boolean => type !== null && type.kind === 'integer' && typeof type.min === 'number' && type.min >= 0

/** The type a function's final value has: the `final` of a stream, else the result. */
const finalOf = (result: unknown): unknown => (typeof result === 'object' && result !== null && (result as Json).kind === 'stream' ? (result as Json).final : result)

/**
 * Checks each function of a metered group against the group's meter: the fields it names exist in the function's final value and its
 * request and are counts. A function marked `unmetered` is left out, and may be marked only in a group that has a meter.
 */
export function checkMetering (groups: ReadonlyMap<string, Json>, functions: Json, errors: string[]): void {
  const counted = new Map<string, number>()
  for (const [name, value] of Object.entries(functions)) {
    if (typeof value !== 'object' || value === null) continue
    const fn = value as Json
    const group = typeof fn.group === 'string' ? groups.get(fn.group) : undefined
    const meter = group?.meter as Json | undefined
    const path = `functions.${name}`
    if (fn.unmetered !== undefined && fn.unmetered !== true) errors.push(`${path}.unmetered: must be true when present`)
    if (meter === undefined) {
      if (fn.unmetered !== undefined) errors.push(`${path}.unmetered: only a function of a group that has a meter may be marked unmetered`)
      continue
    }
    if (fn.unmetered === true) continue
    counted.set(fn.group as string, (counted.get(fn.group as string) ?? 0) + 1)
    const used = Array.isArray(meter.used) ? meter.used : []
    for (const field of used) {
      const names = namesOf(field)
      if (names !== null && !isCountType(typeAt(finalOf(fn.result), names))) errors.push(`${path}.result: the meter counts ${JSON.stringify(field)}, which is not a whole number field, of at least zero, of the final value`)
    }
    const input = typeof meter.input === 'object' && meter.input !== null ? meter.input as Json : undefined
    const takes = (name: unknown): boolean => Array.isArray(fn.args) && (fn.args as Json[]).some((candidate) => candidate?.name === name)
    if (input !== undefined && !takes(input.arg)) errors.push(`${path}.args: the meter counts the input held by the argument ${JSON.stringify(input.arg)}, which the function does not take`)
    const bound = namesOf(meter.bound)
    if (bound === null) continue
    const arg = Array.isArray(fn.args) ? (fn.args as Json[]).find((candidate) => candidate?.name === bound[0]) : undefined
    if (!isCountType(typeAt(arg?.type, bound.slice(1)))) errors.push(`${path}.args: the meter bounds a call by ${JSON.stringify(meter.bound)}, which is not a whole number field, of at least zero, of the request`)
  }
  for (const [id, group] of groups) {
    if (group.meter !== undefined && !counted.has(id)) errors.push(`groups.${id}.meter: every function of the group is unmetered, so there is nothing to count`)
  }
}

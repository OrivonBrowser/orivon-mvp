// The small checks every part of module validation shares. Each one appends
// to `errors` and never throws, so a module is refused with every problem
// named at once.

const CONTROL_CHARACTER = /\p{Cc}/u

export type Json = Record<string, unknown>

/** `value` as an object whose keys are all in `required` or `optional`; null (with errors) otherwise. */
export function strictObject (
  value: unknown,
  path: string,
  required: readonly string[],
  optional: readonly string[],
  errors: string[]
): Json | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${path}: must be an object`)
    return null
  }
  const object = value as Json
  for (const key of Object.keys(object)) {
    if (!required.includes(key) && !optional.includes(key)) errors.push(`${path}: unknown field ${JSON.stringify(key)}`)
  }
  for (const key of required) {
    if (!Object.hasOwn(object, key)) errors.push(`${path}.${key}: required`)
  }
  return object
}

/** A non-empty line of text of at most `max` characters with no control character. */
export function checkText (value: unknown, path: string, max: number, errors: string[]): void {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || CONTROL_CHARACTER.test(value)) {
    errors.push(`${path}: must be text of 1 to ${max} characters with no control character`)
  }
}

/** A flag that is absent or the literal `true`. */
export function checkFlag (value: unknown, path: string, errors: string[]): void {
  if (value !== undefined && value !== true) errors.push(`${path}: must be true when present`)
}

/** A whole number from `min` to `max`. */
export function checkWhole (value: unknown, path: string, min: number, max: number, errors: string[]): void {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) {
    errors.push(`${path}: must be a whole number from ${min} to ${max}`)
  }
}

/** A list of 1 to `max` entries; null (with errors) when it is not. */
export function checkList (value: unknown, path: string, max: number, errors: string[]): readonly unknown[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) {
    errors.push(`${path}: must be a list of 1 to ${max} entries`)
    return null
  }
  return value
}

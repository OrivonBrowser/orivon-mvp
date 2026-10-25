// The one text a module is hashed as: keys in UTF-16 code-unit order at every level,
// no whitespace, so a reformatted file keeps its hash and an edited one does not.

/** `value` as canonical JSON; only plain JSON data (objects, arrays, strings, numbers, booleans, null). */
export function canonicalJson (value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

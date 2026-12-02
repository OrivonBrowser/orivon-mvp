// The values of EIP-712 typed data, read before the hash library is asked. That library reads a value as JavaScript does (a flag is the
// number 1, an empty list is 0, a padded number is a number) and the browser reads it as the standard does: a number is a safe whole
// number or a string of digits, a flag is a flag, bytes are 0x and pairs of hexadecimal digits, a struct has every field it names. A value
// the browser would not read is refused here, so that what the device is shown and what is hashed are the one reading. What comes back is
// the value as declared (the fields its types name, in their order) with an address in capitals written in lower case, which the browser
// takes and a device or a checksum check would not.

const DECIMAL = /^-?[0-9]{1,80}$/
const HEX_NUMBER = /^0x[0-9a-fA-F]{1,64}$/
const HEX_BYTES = /^0x(?:[0-9a-fA-F]{2})*$/
const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const INTEGER = /^(u?)int([0-9]{1,3})?$/
const BYTES = /^bytes([0-9]{1,2})?$/
const ARRAY = /^(.+)\[([0-9]*)\]$/
const MAX_NESTING = 24

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

function integerShape (kind, value) {
  if (typeof value === 'number') return Number.isSafeInteger(value)
  if (typeof value !== 'string') return false
  return DECIMAL.test(value) || (kind === 'u' && HEX_NUMBER.test(value))
}

/**
 * `value` read as `type` under the struct types of `types`, or `undefined` when it is not one.
 * @param {Record<string, Array<{ name: string, type: string }>>} types
 */
export function shaped (types, type, value, nesting = 0) {
  if (nesting > MAX_NESTING) return undefined
  const array = ARRAY.exec(type)
  if (array !== null) {
    if (!Array.isArray(value) || (array[2] !== '' && value.length !== Number(array[2]))) return undefined
    const items = value.map((item) => shaped(types, array[1], item, nesting + 1))
    return items.includes(undefined) ? undefined : items
  }
  if (Object.hasOwn(types, type)) {
    if (!isObject(value)) return undefined
    // No prototype: a field named `__proto__` is a field like any other.
    const out = Object.create(null)
    for (const field of types[type]) {
      if (!Object.hasOwn(value, field.name)) return undefined
      const read = shaped(types, field.type, value[field.name], nesting + 1)
      if (read === undefined) return undefined
      out[field.name] = read
    }
    return out
  }
  if (type === 'bool') return typeof value === 'boolean' ? value : undefined
  if (type === 'string') return typeof value === 'string' ? value : undefined
  if (type === 'address') {
    if (typeof value !== 'string' || !HEX_ADDRESS.test(value)) return undefined
    const digits = value.slice(2)
    return digits === digits.toUpperCase() ? `0x${digits.toLowerCase()}` : value
  }
  const bytes = BYTES.exec(type)
  if (bytes !== null) return typeof value === 'string' && HEX_BYTES.test(value) && (bytes[1] === undefined || value.length === 2 + 2 * Number(bytes[1])) ? value : undefined
  const integer = INTEGER.exec(type)
  return integer !== null && integerShape(integer[1], value) ? value : undefined
}
